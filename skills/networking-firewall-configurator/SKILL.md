---
name: networking-firewall-configurator
description: Configuration de firewalls et règles de sécurité réseau pour iptables/nftables, pfSense, Azure NSG, AWS Security Groups et Cisco ACL. Se déclenche avec "firewall", "iptables", "pfSense", "NSG", "Security Group", "règles firewall", "ports". Also triggers on "firewall rules", "iptables config", "security group rules".
---

# Firewall Configurator

## Workflow

### 1. Inventaire de l'existant
Recenser les règles actives avant toute modification.

```bash
# iptables — lister les règles avec numéros de ligne et compteurs
iptables -nvL --line-numbers

# nftables (Linux moderne)
nft list ruleset

# pfSense — via CLI
pfctl -sr

# Azure NSG — lister toutes les règles effectives sur une NIC
az network nic list-effective-nsg --name myNIC --resource-group myRG -o table

# AWS Security Group — voir les règles entrantes/sortantes
aws ec2 describe-security-groups --group-ids sg-xxxxx \
  --query 'SecurityGroups[*].{In:IpPermissions,Out:IpPermissionsEgress}'
```

### 2. Matrice de flux

Avant d'écrire une règle, remplir ce tableau pour chaque flux :

| Source | Destination | Port/Proto | Sens | Justification |
|--------|-------------|------------|------|---------------|
| 10.0.1.0/24 | 10.0.2.10 | 443/tcp | IN | API frontend→backend |
| 0.0.0.0/0 | 10.0.5.0/24 | 22/tcp | IN | Accès SSH ops (à restreindre) |

**Critère de décision — quelle plateforme ?**
- Machine Linux bare-metal/VM → `nftables` (iptables en legacy)
- Routeur/appliance BSD → `pfSense` / `pfctl`
- Infra Azure → NSG (attaché subnet ou NIC)
- Infra AWS → Security Group (stateful) + NACL (stateless)
- On-prem Cisco → ACL étendue

### 3. Rédaction des règles

**iptables — politique par défaut DROP + règles minimales**
```bash
# Préparer d'abord le rollback automatique (étape 5), puis lancer le tout en un seul script.
# Repasser en ACCEPT avant de vider : un flush sous politique DROP coupe la session SSH.
# Attention : -F efface aussi les règles posées par Docker et fail2ban (à redémarrer ensuite).
iptables -P INPUT ACCEPT
iptables -F && iptables -X
iptables -P OUTPUT ACCEPT

# Permettre loopback et connexions établies
iptables -A INPUT -i lo -j ACCEPT
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT

# SSH restreint à un bastion
iptables -A INPUT -s 10.0.0.5/32 -p tcp --dport 22 -m comment --comment "SSH depuis bastion" -j ACCEPT

# HTTPS public
iptables -A INPUT -p tcp --dport 443 -j ACCEPT

# Poser la politique DROP EN DERNIER, une fois les règles d'autorisation en place
iptables -P INPUT DROP
iptables -P FORWARD DROP

# IPv6 : ces règles n'ont aucun effet dessus — refaire l'équivalent avec ip6tables (accepter ipv6-icmp)

# Persister (Debian/Ubuntu, paquet iptables-persistent) — après avoir testé une NOUVELLE connexion SSH
iptables-save > /etc/iptables/rules.v4
```

**nftables — équivalent moderne**
```nft
table inet filter {
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    meta l4proto ipv6-icmp accept   # sans lui, IPv6 ne fonctionne plus (découverte de voisins)
    ip saddr 10.0.0.5 tcp dport 22 accept comment "SSH bastion"
    tcp dport 443 accept
    limit rate 5/second counter log prefix "DROP: " drop
  }
  chain forward { type filter hook forward priority 0; policy drop; }
  chain output  { type filter hook output  priority 0; policy accept; }
}
```

**Azure NSG via CLI**
```bash
# Autoriser HTTPS entrant, priorité 100 (plus petit = priorité haute)
az network nsg rule create \
  --resource-group myRG \
  --nsg-name myNSG \
  --name Allow-HTTPS-In \
  --priority 100 \
  --direction Inbound \
  --access Allow \
  --protocol Tcp \
  --destination-port-ranges 443 \
  --description "HTTPS public"

# Facultatif : la règle par défaut DenyAllInBound (65500) refuse déjà le reste.
# Cette règle 4096 passe avant AllowVnetInBound et AllowAzureLoadBalancerInBound :
# sans règles Allow explicites, elle coupe le trafic interne du VNet et les sondes du Load Balancer.
az network nsg rule create \
  --resource-group myRG --nsg-name myNSG \
  --name DenyAll-In --priority 4096 \
  --direction Inbound --access Deny \
  --protocol '*' --destination-port-ranges '*'
```

**AWS Security Group via CLI**
```bash
# Autoriser HTTPS depuis Internet
aws ec2 authorize-security-group-ingress \
  --group-id sg-xxxxx \
  --protocol tcp --port 443 --cidr 0.0.0.0/0

# Révoquer une règle existante
aws ec2 revoke-security-group-ingress \
  --group-id sg-xxxxx \
  --protocol tcp --port 3389 --cidr 0.0.0.0/0
```

### 4. Validation avant production

```bash
# Tester l'ouverture d'un port TCP (connexion complète, sans envoi de données)
nc -zv 10.0.2.10 443

# Envoyer un simple SYN avec hping3 (sans établir la connexion)
hping3 -S -p 443 10.0.2.10

# Test de port bloqué (doit timeout)
curl -s --connect-timeout 3 http://10.0.2.10:8080; [ $? -eq 28 ] && echo "Bloqué OK"  # 28 = délai dépassé ; 7 = connexion refusée

# Azure — tester le routage effectif
az network watcher test-connectivity \
  --resource-group myRG \
  --source-resource myVM \
  --dest-address 10.0.2.10 --dest-port 443
```

### 5. Déploiement avec rollback prêt

```bash
# 1. Sauvegarder AVANT toute modification
iptables-save > /root/iptables_backup.rules

# 2. À distance (SSH) : programmer le rollback automatique AVANT d'appliquer (paquet "at")
echo "iptables-restore < /root/iptables_backup.rules" | at now + 5 minutes

# 3. Appliquer les nouvelles règles (script à rouler)
bash apply_rules.sh

# 4. Garder la session ouverte et tester une NOUVELLE connexion SSH depuis un autre terminal.
#    Si elle passe, annuler le rollback (numéro donné par atq) :
atq
atrm 12

# Rollback manuel en 1 ligne
iptables-restore < /root/iptables_backup.rules
```

Sur Debian/Ubuntu, `iptables-apply -t 60 /etc/iptables/rules.v4` (paquet `iptables`) fait la même chose : il restaure les anciennes règles sans confirmation sous 60 s.

### 6. Journalisation et monitoring

```bash
# iptables — journaliser ce qui va être refusé : la règle LOG s'ajoute EN FIN de chaîne (-A),
# après tous les ACCEPT ; en tête (-I) elle journaliserait tout le trafic
iptables -A INPUT -m limit --limit 5/min -j LOG --log-prefix "FW-DROP: " --log-level 4

# Analyser les logs (systemd) : sources les plus refusées
journalctl -k | grep "FW-DROP" | grep -o 'SRC=[^ ]*' | sort | uniq -c | sort -rn | head -n 20
```

```nft
# nftables — compteur + log, en dernière règle de la chaîne input
table inet filter {
  chain input {
    ...
    limit rate 5/minute log prefix "FW-DROP: "
    counter drop
  }
}
```

Outils de monitoring recommandés :
- **iptraf-ng** — trafic réseau temps réel
- **fail2ban** — ban automatique sur patterns de logs
- **Azure VNet flow logs** — activer via Azure Network Watcher (les NSG flow logs ne peuvent plus être créés et s'arrêtent le 30/09/2027)
- **AWS VPC Flow Logs** — activer sur le VPC ou ENI cible

### 7. Documentation

Chaque règle doit avoir : date, auteur, ticket associé, justification. Versionner avec git.

---

## Garde-fous / Anti-patterns

| Anti-pattern | Risque | Correction |
|---|---|---|
| Politique par défaut ACCEPT | Toute règle manquante = ouverture | Toujours `policy drop` en INPUT/FORWARD |
| Règle `0.0.0.0/0` sur port 22 | Exposition SSH au monde | Restreindre au bastion ou VPN |
| Appliquer sans backup | Rollback impossible | `iptables-save` avant chaque modif |
| Priorités NSG collées (100, 101, 102…) | Azure refuse deux règles de même priorité et même sens : plus de place pour insérer | Espacer de 100 (100, 200, 300…) |
| Security Group sans description | Audit impossible | Toujours renseigner le champ `description` |
| Règles temporaires jamais nettoyées | Surface d'attaque croissante | Revue trimestrielle + TTL documenté |
| Ouvrir un range de ports (1000-9000) | Moindre privilège violé | Ouvrir uniquement les ports nécessaires |
| NACL AWS stateless oublié | Réponses bloquées en sortie | Toujours paire IN+OUT sur NACL |

## Bonnes pratiques 2026

- **Zero-trust perimeter** : ne pas faire confiance au trafic est-ouest interne ; appliquer des NSG/SG aussi entre sous-réseaux internes.
- **Infrastructure as Code** : gérer les règles via Terraform/Bicep, jamais en mode console manuel en prod.
- **Tagging obligatoire** (cloud) : chaque SG/NSG doit avoir les tags `env`, `owner`, `ticket`.
- **Audit régulier** : exécuter un scan de règles inutilisées (`aws ec2 describe-security-groups` + script de comparaison avec les flux réels via VPC Flow Logs).
- **Séparation SSH/RDP** : accès administration uniquement via bastion ou VPN, jamais exposé directement.
- **IPv6** : toujours configurer `ip6tables` ou les règles NSG IPv6 en parallèle ; une règle IPv4 n'affecte pas IPv6.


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
