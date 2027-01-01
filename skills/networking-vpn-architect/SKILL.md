---
name: networking-vpn-architect
description: Conception et déploiement de VPN incluant WireGuard, OpenVPN, IPSec pour les architectures site-to-site et remote access. Se déclenche avec "VPN", "WireGuard", "OpenVPN", "IPSec", "tunnel VPN", "site-to-site". Also triggers on "set up a VPN", "WireGuard config", "site-to-site tunnel".
---

# VPN Architect

## 1. Analyse des besoins

Collecter avant toute chose :
- **Type de topologie** : remote access (utilisateurs nomades), site-to-site (interconnexion de réseaux), mesh (chaque pair parle à tous les autres)
- **Volume** : nombre de pairs/utilisateurs simultanés, débit attendu (Mbps), latence cible (ms)
- **Contraintes** : OS clients (Linux/Windows/macOS/mobile), pare-feux traversés (NAT, DPI), conformité (PCI-DSS, HDS, ISO 27001)
- **HA** : tolérance aux pannes requise ? actif/actif ou actif/passif ?

## 2. Critères de choix du protocole

| Critère | WireGuard | OpenVPN | IPSec/IKEv2 |
|---|---|---|---|
| Performance | Excellent (kernel) | Moyen (userspace) | Bon (kernel natif) |
| Traversée NAT | Facile (UDP 51820) | Facile (UDP/TCP 1194) | Difficile (NAT-T UDP 4500) |
| PKI/Certs | Non (clés Curve25519) | Oui (TLS/certs) | Oui (IKEv2 + certs) |
| Interop. équipements réseau | Faible | Moyen | Excellent (Cisco, Fortinet…) |
| Support mobile natif | Android/iOS (app) | App tierce | Natif iOS/Android/Windows |
| Auditabilité code | ~4 000 lignes | ~100 000 lignes | Variable |

**Règle de décision** : WireGuard en priorité pour les nouveaux déploiements Linux ; IPSec/IKEv2 si interopérabilité avec équipements existants ; OpenVPN si contrainte TCP 443 (pare-feu strict).

## 3. Conception de la topologie

**Hub-and-spoke** (remote access courant) :
```
Clients ──► WireGuard/OpenVPN Gateway ──► LAN 10.0.0.0/8
              |
              └── 10.8.0.0/24 (pool VPN)
```

**Site-to-site par un hub (WireGuard)** :
```
Site A (10.1.0.0/24) ◄──► Hub (10.0.0.1) ◄──► Site B (10.2.0.0/24)
                            ▲
                            └── Site C (10.3.0.0/24)
```

Règles de subnetting : choisir des plages RFC 1918 qui ne se chevauchent ni entre sites ni avec le pool VPN ; réserver /24 par site minimum.

## 4. Déploiement WireGuard (exemple serveur Linux)

```bash
# Installation (Debian/Ubuntu)
apt install wireguard

# Génération des clés serveur
umask 077
wg genkey | tee /etc/wireguard/server_private.key | wg pubkey > /etc/wireguard/server_public.key

# Routage : sans lui, le tunnel monte mais les clients n'atteignent pas le LAN
echo 'net.ipv4.ip_forward = 1' > /etc/sysctl.d/99-wireguard.conf
sysctl --system

# Génération clé client (mieux : sur le client, et n'envoyer que la clé publique)
wg genkey | tee client1_private.key | wg pubkey > client1_public.key
```

```ini
# /etc/wireguard/wg0.conf — Serveur (remplacer eth0 par l'interface de sortie)
[Interface]
Address = 10.8.0.1/24
ListenPort = 51820
PrivateKey = <SERVER_PRIVATE_KEY>
PostUp   = iptables -A FORWARD -i wg0 -j ACCEPT; iptables -t nat -A POSTROUTING -o eth0 -j MASQUERADE
PostDown = iptables -D FORWARD -i wg0 -j ACCEPT; iptables -t nat -D POSTROUTING -o eth0 -j MASQUERADE

[Peer]  # Client 1
PublicKey  = <CLIENT1_PUBLIC_KEY>
AllowedIPs = 10.8.0.2/32
```

```bash
# Activer et démarrer
systemctl enable --now wg-quick@wg0
```

```ini
# Profil client (wg0.conf côté client)
[Interface]
Address    = 10.8.0.2/24
PrivateKey = <CLIENT1_PRIVATE_KEY>
DNS        = 10.8.0.1     # seulement si un résolveur écoute sur la gateway

[Peer]
PublicKey  = <SERVER_PUBLIC_KEY>
Endpoint   = vpn.example.com:51820
AllowedIPs = 10.0.0.0/8   # split tunnel : seulement le LAN interne
# AllowedIPs = 0.0.0.0/0  # full tunnel
PersistentKeepalive = 25
```

## 5. Déploiement OpenVPN (site-to-site avec PKI)

```bash
# PKI avec easy-rsa 3
apt install easy-rsa
make-cadir /etc/openvpn/easy-rsa && cd /etc/openvpn/easy-rsa
./easyrsa init-pki
./easyrsa build-ca            # avec phrase secrète ; idéalement sur une machine hors ligne, pas sur le serveur VPN
./easyrsa build-server-full vpn-server nopass
./easyrsa build-client-full client1 nopass
openvpn --genkey secret /etc/openvpn/ta.key
```

```text
# server.conf (extrait chiffrement, OpenVPN 2.6+)
dh none
tls-version-min 1.3
tls-ciphersuites TLS_AES_256_GCM_SHA384
data-ciphers AES-256-GCM:CHACHA20-POLY1305
tls-crypt /etc/openvpn/ta.key
remote-cert-tls client
```

## 6. IPSec/IKEv2 avec StrongSwan

```text
# /etc/swanctl/conf.d/site-to-site.conf — un réglage par ligne (pas de « ; »)
connections {
  site-b {
    remote_addrs  = 203.0.113.2
    local {
      auth = psk
      id = @site-a.example.com
    }
    remote {
      auth = psk
      id = @site-b.example.com
    }
    children {
      net-net {
        local_ts  = 10.1.0.0/24
        remote_ts = 10.2.0.0/24
        esp_proposals = aes256gcm128-x25519
        start_action  = trap
      }
    }
    proposals = aes256-sha512-x25519
  }
}
secrets {
  ike-site-b {
    id = @site-b.example.com
    secret = "ChangeMeViaVault"
  }
}
```

Charger avec `swanctl --load-all`. Les retransmissions IKE se règlent globalement dans `/etc/strongswan.conf` (section `charon`), pas dans `swanctl.conf` :

```text
charon {
  retransmit_timeout = 4.0
  retransmit_tries = 5
  retransmit_base = 1.8
}
```

## 7. Haute disponibilité

- **WireGuard** : 2 gateways en actif/passif avec la même configuration (même clé privée, mêmes pairs) et une VIP gérée par keepalived ; l'`Endpoint` des clients pointe la VIP.
- **OpenVPN** : plusieurs lignes `remote` (+ `remote-random`) dans le profil client ; l'édition communautaire ne réplique pas les sessions, le client se reconnecte. Sinon, OpenVPN Access Server en cluster.
- **BGP over VPN** : injecter les routes dynamiquement via FRRouting pour le failover automatique site-to-site.

```text
# Keepalived VIP pour WireGuard HA
vrrp_instance VPN_GW {
    state MASTER
    interface eth0
    virtual_router_id 51
    priority 100
    virtual_ipaddress { 192.168.1.10/24 }
}
```

## 8. Monitoring et rotation des clés

```bash
# État des pairs WireGuard (dernière handshake, trafic)
wg show wg0

# Alerte : dernier handshake > 3 min → pair potentiellement down (si PersistentKeepalive actif)
wg show wg0 latest-handshakes

# Rotation de la clé d'un client (courte coupure : une AllowedIPs n'appartient qu'à un seul pair)
# 1. Sur le client : générer la nouvelle paire, transmettre seulement la clé publique
# 2. Sur le serveur : l'ajout bascule 10.8.0.2 de l'ancienne clé vers la nouvelle
NEW_PUB="<nouvelle clé publique>"
OLD_PUB="<ancienne clé publique>"
wg set wg0 peer "$NEW_PUB" allowed-ips 10.8.0.2/32
# 3. Mettre le client à jour, vérifier le handshake, puis supprimer l'ancienne clé et persister
wg set wg0 peer "$OLD_PUB" remove
wg-quick save wg0
```

Rotation des certificats OpenVPN : automatiser avec easy-rsa ou `vault pki` (CA privée uniquement : avec une CA publique comme Let's Encrypt en `ca`, n'importe quel certificat émis par elle serait accepté) ; publier la CRL (`crl-verify`) à chaque révocation ; alerter 30 jours avant expiration.

## 9. Garde-fous et anti-patterns

| Anti-pattern | Risque | Correction |
|---|---|---|
| PPTP ou L2TP sans IPSec | Compromission triviale | Migrer vers WireGuard/IKEv2 |
| Pre-shared key identique pour tous les sites | Compromission d'un site = tous compromis | PSK unique par tunnel |
| `AllowedIPs = 0.0.0.0/0` sans DNS interne | Fuite DNS hors tunnel | Pousser DNS + forcer DNS leak protection |
| Certificat CA exposé sur le serveur VPN | Émission de faux certs | Stocker la CA offline ou dans un HSM/Vault |
| Pas de PersistentKeepalive derrière NAT | Tunnel silencieusement mort | Ajouter `PersistentKeepalive = 25` |
| Split tunneling sans audit des routes | Données sensibles hors tunnel | Auditer `ip route` côté client après connexion |
| Ports VPN standards non changés sur internet | Scan automatique + attaques | Changer le port ou utiliser port-knocking |

## 10. Bonnes pratiques 2026

- **Cryptographie** : préférer X25519 (ECDH) + ChaCha20-Poly1305 ou AES-256-GCM ; bannir RSA < 4096 bits, SHA-1, 3DES.
- **Zero Trust** : coupler le VPN à une vérification de posture (EDR, patch level) via un IdP (Tailscale, Cloudflare Access, Headscale).
- **Secrets** : stocker les PSK et clés privées dans HashiCorp Vault ou AWS Secrets Manager ; jamais en clair dans un dépôt git.
- **Logs** : activer le logging des connexions (IP source, durée, volume) avec rétention 90 jours minimum pour les audits.
- **IPv6** : prévoir un adressage dual-stack dès la conception ; WireGuard supporte nativement IPv6.
- **Segmentation** : utiliser des VLAN/VRF distincts par catégorie d'utilisateurs derrière le VPN (employés, partenaires, IoT).


## Communication Rules — MANDATORY

- Ultra-concise. No filler, no preamble, no pleasantries.
- Never say "happy to help", "sure!", "great question", "let me", or similar.
- Tool first, talk second. Act before explaining.
- Result first. Lead with outcome, not process.
- Stop when done. No summary, no recap, no trailing commentary.
- No politeness wrappers. Direct and blunt.
- Minimum words. If one word works, do not use ten.
- No unsolicited explanations.
- No emoji unless asked.
