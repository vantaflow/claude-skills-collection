---
name: linux-linux-security-hardener
description: Durcissement sécurité Linux — SSH, fail2ban, SELinux, audit, gestion des utilisateurs et mises à jour. Se déclenche avec "sécurité Linux", "hardening Linux", "SSH sécurisé", "fail2ban", "SELinux", "audit Linux". Also triggers on "harden a Linux server", "SSH hardening", "fail2ban and SELinux".
---

# Linux Security Hardener

## Étape 1 — Audit initial (baseline)

Avant toute modification, mesurer l'état de sécurité actuel.

```bash
# Score global Lynis
lynis audit system --quick 2>/dev/null | grep -E "Hardening index|Warning|Suggestion"

# Ports en écoute
ss -tulnp

# Comptes avec shell interactif (hors root et comptes système)
awk -F: '$7 ~ /bash|sh|zsh/ && $3 >= 1000' /etc/passwd

# Services actifs
systemctl list-units --type=service --state=running

# SUID/SGID non attendus
find / -xdev \( -perm -4000 -o -perm -2000 \) -type f 2>/dev/null | sort
```

**Critère de décision :** Lynis score < 65 = hardening prioritaire. Score 65-80 = corrections ciblées. > 80 = maintenance continue.

---

## Étape 2 — Durcissement SSH

**Toujours garder une session SSH ouverte avant de modifier `sshd_config`.** Ordre à respecter pour ne pas s'enfermer dehors :

1. Déposer la clé publique de chaque compte listé dans `AllowUsers` et vérifier qu'une connexion **par clé** fonctionne.
2. Ouvrir le nouveau port dans le pare-feu de la machine **et** du fournisseur cloud ; avec SELinux : `semanage port -a -t ssh_port_t -p tcp 2222`.
3. Garder `Port 22` à côté de `Port 2222` le temps du test.
4. Recharger, ouvrir une **nouvelle** session sur 2222, et seulement ensuite retirer `Port 22`.

```text
# /etc/ssh/sshd_config — paramètres minimaux
Port 22                            # à retirer une fois 2222 testé
Port 2222                          # changer le port par défaut
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no    # sinon PAM peut encore demander un mot de passe
PubkeyAuthentication yes
AuthorizedKeysFile .ssh/authorized_keys
AllowUsers deployer ops-user       # liste blanche explicite
MaxAuthTries 3
LoginGraceTime 30
ClientAliveInterval 300
ClientAliveCountMax 2
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
Banner /etc/ssh/banner.txt
Ciphers chacha20-poly1305@openssh.com,aes256-gcm@openssh.com
MACs hmac-sha2-512-etm@openssh.com,hmac-sha2-256-etm@openssh.com
# Échanges de clés post-quantiques d'abord ; mlkem768 demande OpenSSH 9.9+ (le retirer si sshd -t le refuse)
KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512@openssh.com,curve25519-sha256,diffie-hellman-group16-sha512
```

```bash
# Valider la config avant reload (unité ssh sur Debian/Ubuntu, sshd sur RHEL)
sshd -t && systemctl reload ssh

# Ubuntu 22.10+ : si ssh.socket est actif, c'est lui qui ouvre le port, à relancer après un changement de port
# (ne pas le démarrer s'il est inactif : il entrerait en conflit avec ssh.service)
if systemctl is-active -q ssh.socket; then systemctl daemon-reload; systemctl restart ssh.socket; fi

# Valeurs réellement appliquées : /etc/ssh/sshd_config.d/*.conf est lu en premier et l'emporte
sshd -T | grep -E '^(port|passwordauthentication|permitrootlogin|allowusers) '
```

---

## Étape 3 — fail2ban

```ini
# /etc/fail2ban/jail.local
[DEFAULT]
bantime  = 1h
findtime = 10m
maxretry = 4
# Ne jamais se bannir soi-même : ajouter l'IP du bastion ou du VPN
ignoreip = 127.0.0.1/8 ::1

[sshd]
enabled  = true
port     = 2222
# sshd écrit dans le journal systemd (logpath est alors ignoré)
backend  = systemd

[nginx-http-auth]
enabled  = true
# nginx écrit dans ses fichiers : avec backend = systemd, cette prison ne verrait rien
backend  = auto
```

```bash
# Statut et bans actifs
fail2ban-client status sshd
fail2ban-client banned          # liste toutes les IP bannies
fail2ban-client set sshd unbanip 1.2.3.4   # débannir manuellement
```

---

## Étape 4 — Gestion utilisateurs et privilèges

```bash
# Verrouiller un compte inutilisé
usermod -L -e 1 ancien-user     # -e 1 = date expiration passée

# Expiration des mots de passe : comptes administrateurs, ou si une norme l'impose
# (NIST SP 800-63B-4 et CNIL déconseillent le renouvellement périodique pour les simples utilisateurs)
chage -M 90 -W 14 -I 30 username
chage -l username               # vérifier

# Sudoers granulaire : toujours passer par visudo, qui refuse une syntaxe cassée
visudo -f /etc/sudoers.d/deployer
```

```ini
# /etc/security/pwquality.conf — politique mots de passe (pam_pwquality)
minlen = 14
dcredit = -1
ucredit = -1
lcredit = -1
ocredit = -1
maxrepeat = 3
```

```text
# /etc/sudoers.d/deployer
deployer ALL=(root) NOPASSWD: /usr/bin/systemctl restart nginx, /usr/bin/systemctl reload nginx
```

---

## Étape 5 — SELinux / AppArmor

**SELinux (RHEL/CentOS/Fedora)**

```bash
sestatus                        # vérifier le mode
setenforce 1                    # enforcing temporairement (impossible si SELinux est « disabled »)
# /etc/selinux/config : SELINUX=enforcing, seulement après une période en permissive sans refus.
# Depuis « disabled » : passer d'abord en permissive, puis touch /.autorelabel et redémarrer,
# sinon la machine peut ne plus démarrer ou refuser SSH

# Diagnostiquer un AVC denial
ausearch -m AVC -ts recent | audit2why
# Générer une politique minimale
ausearch -m AVC -ts recent | audit2allow -M mypolicy
semodule -i mypolicy.pp
```

**AppArmor (Debian/Ubuntu)**

```bash
aa-status                       # profils actifs
aa-enforce /etc/apparmor.d/*    # passer en enforce
aa-logprof                      # générer profil depuis les logs
```

**Critère :** Toujours enforcing en prod. `complain` uniquement pendant le test d'un nouveau service.

---

## Étape 6 — auditd (traçabilité)

```text
# /etc/audit/rules.d/hardening.rules
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/sudoers -p wa -k sudoers
-w /etc/ssh/sshd_config -p wa -k sshd_config
-a always,exit -F arch=b64 -S execve -F euid=0 -k root_commands
-a always,exit -F arch=b64 -S open,openat -F exit=-EACCES -k access_denied
```

```bash
augenrules --load               # appliquer les règles
auditctl -l                     # lister les règles actives
ausearch -k sudoers -ts today   # recherche par clé
aureport --summary              # rapport synthétique
```

---

## Étape 7 — Firewall (nftables / firewalld)

Écrire le jeu de règles dans un fichier et le charger d'un bloc : taper d'abord `policy drop` puis les règles une à une coupe SSH dès la première commande.

```nft
#!/usr/sbin/nft -f
# /etc/nftables.conf — exemple minimal, à adapter aux services exposés
# flush ruleset efface aussi les règles de Docker et fail2ban : redémarrer ces services ensuite
flush ruleset

table inet filter {
  chain input {
    type filter hook input priority 0; policy drop;
    iif lo accept
    ct state established,related accept
    meta l4proto { icmp, ipv6-icmp } accept   # IPv6 ne marche pas sans ICMPv6
    tcp dport { 22, 2222 } accept             # retirer 22 une fois 2222 testé ; idéalement limiter à l'IP du bastion
    tcp dport { 80, 443 } accept              # si serveur web
  }
}
```

```bash
# 1. Sauvegarder et programmer un retour arrière automatique dans 5 minutes
{ echo 'flush ruleset'; nft list ruleset; } > /root/nft-avant.conf
systemd-run --on-active=5min --unit=nft-rollback /usr/sbin/nft -f /root/nft-avant.conf

# 2. Vérifier la syntaxe, puis charger d'un bloc
nft -c -f /etc/nftables.conf && nft -f /etc/nftables.conf

# 3. Tester une NOUVELLE connexion SSH ; si elle passe, annuler le retour arrière et activer au démarrage
systemctl stop nft-rollback.timer
systemctl enable nftables
```

Ne pas limiter SSH avec un `limit rate` global : il est partagé par toutes les sources, un robot qui scanne suffirait à bloquer l'administrateur. Laisser fail2ban s'en charger.

---

## Étape 8 — Mises à jour automatiques

```bash
# Debian/Ubuntu
apt install unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
# /etc/apt/apt.conf.d/50unattended-upgrades : activer "security" uniquement

# RHEL/CentOS
dnf install dnf-automatic
# /etc/dnf/automatic.conf : apply_updates = yes, upgrade_type = security
systemctl enable --now dnf-automatic-install.timer
```

---

## Garde-fous et anti-patterns

| Piège | Conséquence | Solution |
|---|---|---|
| `setenforce 0` pour débloquer un service | Désactive toute isolation SELinux | Utiliser `audit2allow` pour créer une politique ciblée |
| `PermitRootLogin yes` "temporairement" | Oubli fréquent, vecteur d'attaque majeur | Créer un compte dédié avec sudo limité |
| Modifier `sshd_config` sans session ouverte | Exclusion complète du serveur | Garder 2 sessions actives, valider avec `sshd -t` |
| `NOPASSWD: ALL` dans sudoers | Escalade de privilèges triviale | Lister les commandes exactes autorisées |
| Désactiver `auditd` pour les perfs | Aucune traçabilité forensique | Augmenter le tampon avec `-b 8192` dans `/etc/audit/rules.d/` |
| Mauvais `backend` fail2ban | Prison active mais qui ne voit aucun log | `systemd` pour ce qui écrit dans journald (sshd), `auto` pour ce qui écrit dans un fichier (nginx) |
| Oublier les mises à jour du noyau | Vulnérabilités persistantes | `needrestart -r a` post-upgrade, planifier reboot maintenance |

---

## Checklist finale

```bash
# Vérifications post-hardening
lynis audit system --quick | grep "Hardening index"
sshd -T | grep -E "permitrootlogin|passwordauthentication|port"
fail2ban-client status
sestatus || aa-status
auditctl -l | wc -l
ss -tulnp | grep -v "127.0.0.1\|::1"
awk -F: '$2 == "" {print $1}' /etc/shadow  # comptes sans mot de passe
```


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
