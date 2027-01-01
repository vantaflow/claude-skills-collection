---
name: dev-web3-dapp-builder
description: Développement d'applications décentralisées (dApps) Web3. Se déclenche avec "dApp", "Web3", "blockchain app", "ethers.js", "wagmi", "Hardhat", "Foundry", "MetaMask", "wallet connect". Also triggers on "build a dApp", "connect a wallet", "smart contract frontend".
---

# Web3 dApp Builder

## Critères de décision : stack recommandée (2026)

| Besoin | Recommandation |
|---|---|
| Smart contracts Solidity | **Foundry** (tests rapides, fork mainnet natif) |
| Scripts de déploiement complexes | Hardhat 3 + Hardhat Ignition ou Foundry `script/` |
| Frontend wallet | **wagmi v2 + viem** (remplace ethers.js v5) ; wagmi v3 existe, mais RainbowKit et ConnectKit exigent encore la v2 (au 01/01/2027) |
| Multi-wallet | **RainbowKit** ou ConnectKit sur WalletConnect v2 |
| Indexation événements | **The Graph** (subgraph) ou **Ponder** (self-hosted, TypeScript) |
| Monitoring/alertes | **Tenderly** ou **OpenZeppelin Monitor + Relayer** (open source, auto-hébergés ; Defender a fermé le 01/07/2026) |
| Chaîne L2 | Base, Arbitrum, Optimism selon volume/coût gas |
| Account Abstraction | **ERC-4337** + Pimlico/Biconomy Bundler |

---

## Workflow en étapes

### 1. Initialiser le projet

```bash
# Monorepo recommandé (contracts + frontend séparés)
mkdir my-dapp && cd my-dapp
pnpm init

# Foundry pour les contracts
git init                       # forge installe ses dépendances en sous-modules git
forge init contracts
(cd contracts && forge install OpenZeppelin/openzeppelin-contracts)

# Frontend Next.js + wagmi
pnpm create next-app frontend --typescript
cd frontend
pnpm add wagmi@2 viem@2 @tanstack/react-query   # wagmi@2 : exigé par RainbowKit 2.x
pnpm add @rainbow-me/rainbowkit
```

Fichier `wagmi.config.ts` minimal :

```typescript
import { getDefaultConfig } from '@rainbow-me/rainbowkit'
import { http } from 'wagmi'
import { mainnet, sepolia, base } from 'wagmi/chains'

// getDefaultConfig crée les connecteurs des wallets ; projectId gratuit chez WalletConnect (Reown)
export const config = getDefaultConfig({
  appName: 'Ma dApp',
  projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID!,
  ssr: true,
  chains: [mainnet, sepolia, base],
  transports: {
    [mainnet.id]: http(process.env.NEXT_PUBLIC_ALCHEMY_MAINNET),
    [sepolia.id]: http(process.env.NEXT_PUBLIC_ALCHEMY_SEPOLIA),
    [base.id]: http(process.env.NEXT_PUBLIC_ALCHEMY_BASE),
  },
})
```

---

### 2. Développer les smart contracts

Structure Foundry recommandée :

```
contracts/
├── src/
│   └── MyToken.sol
├── script/
│   └── Deploy.s.sol
├── test/
│   └── MyToken.t.sol
└── foundry.toml
```

Snippet `Deploy.s.sol` :

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Script} from "forge-std/Script.sol";
import {MyToken} from "../src/MyToken.sol";

contract DeployScript is Script {
    function run() external returns (MyToken token) {
        // Propriétaire passé explicitement : dans run(), msg.sender n'est pas forcément
        // le compte qui signe, et le contrat appartiendrait alors à une adresse inconnue
        address owner = vm.envAddress("TOKEN_OWNER");
        vm.startBroadcast(); // signataire fourni par --account ou --ledger
        token = new MyToken(owner);
        vm.stopBroadcast();
    }
}
```

```bash
# Clé de déploiement chiffrée sur disque (une seule fois), jamais en clair dans .env
cast wallet import deployer --interactive

# Déploiement sur Sepolia
forge script script/Deploy.s.sol --rpc-url "$SEPOLIA_RPC" --account deployer --broadcast --verify
```

---

### 3. Générer et consommer l'ABI côté frontend

```bash
# ABI en TypeScript « as const » : importée depuis un .json, elle perdrait ses types littéraux
forge build
mkdir -p ../frontend/src/abi
{ printf 'export const myTokenAbi = '; forge inspect MyToken abi --json; printf ' as const\n'; } \
  > ../frontend/src/abi/MyToken.ts
```

Hook wagmi typé (`useReadContract`) :

```typescript
import { useReadContract, useWaitForTransactionReceipt, useWriteContract } from 'wagmi'
import { myTokenAbi } from '@/abi/MyToken'

const TOKEN_ADDRESS = '0x...' as const

// Lecture
export function useTokenBalance(address: `0x${string}`) {
  return useReadContract({
    address: TOKEN_ADDRESS,
    abi: myTokenAbi,
    functionName: 'balanceOf',
    args: [address],
  })
}

// Écriture avec gestion d'état complète
export function useTransfer() {
  const { writeContract, data: hash, isPending, error } = useWriteContract()
  // « envoyée » n'est pas « confirmée » : attendre le reçu avant d'afficher un succès
  const { isLoading: isConfirming, isSuccess, error: receiptError } =
    useWaitForTransactionReceipt({ hash })

  function transfer(to: `0x${string}`, amount: bigint) {
    writeContract({
      address: TOKEN_ADDRESS,
      abi: myTokenAbi,
      functionName: 'transfer',
      args: [to, amount],
    })
  }

  return { transfer, isPending, isConfirming, isSuccess, error: error ?? receiptError }
}
```

---

### 4. Wallet integration (RainbowKit)

```tsx
// app/providers.tsx
'use client'
import { RainbowKitProvider } from '@rainbow-me/rainbowkit'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WagmiProvider } from 'wagmi'
import { config } from '@/wagmi.config'
import '@rainbow-me/rainbowkit/styles.css'

const queryClient = new QueryClient()

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider>{children}</RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
```

Gestion du réseau incorrect :

```typescript
import { useAccount, useSwitchChain } from 'wagmi'
import { base } from 'wagmi/chains'

function NetworkGuard({ children }) {
  // chainId du wallet ; useChainId() ne rend que les chaînes déclarées dans la config
  const { isConnected, chainId } = useAccount()
  const { switchChain } = useSwitchChain()

  if (isConnected && chainId !== base.id) {
    return (
      <button onClick={() => switchChain({ chainId: base.id })}>
        Switch to Base
      </button>
    )
  }
  return children
}
```

---

### 5. Indexation avec The Graph (subgraph)

```bash
npm install -g @graphprotocol/graph-cli
graph init my-subgraph      # protocole, contrat et réseau sont demandés (slug : Subgraph Studio)
```

`schema.graphql` minimal :

```graphql
type Transfer @entity(immutable: true) {
  id: Bytes!
  from: Bytes!
  to: Bytes!
  value: BigInt!
  blockTimestamp: BigInt!
}
```

Query côté frontend :

```typescript
const TRANSFERS_QUERY = `{
  transfers(first: 20, orderBy: blockTimestamp, orderDirection: desc) {
    id from to value blockTimestamp
  }
}`

const { data } = await fetch(SUBGRAPH_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: TRANSFERS_QUERY }),
}).then(r => r.json())
```

---

### 6. Tests Foundry

```solidity
// test/MyToken.t.sol
contract MyTokenTest is Test {
    MyToken token;
    address alice = makeAddr("alice");

    function setUp() public {
        token = new MyToken(address(this));
        token.transfer(alice, 100e18);
    }

    // Fork test mainnet
    function testFork_SwapOnUniswap() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC"), 19_000_000);
        // ... interactions avec Uniswap réel
    }

    function test_transferFailsWithoutBalance() public {
        vm.prank(alice);
        vm.expectRevert();
        token.transfer(address(this), 999e18);
    }
}
```

```bash
forge test -vvv
forge coverage --report lcov
```

---

### 7. Déploiement multi-chaîne

Fichier `deploy.sh` :

```bash
#!/usr/bin/env bash
# bash ≥ 4 ; variables attendues : MAINNET_RPC, BASE_RPC, ARBITRUM_RPC, ETHERSCAN_API_KEY, TOKEN_OWNER
set -euo pipefail
CHAINS=("mainnet" "base" "arbitrum")
for chain in "${CHAINS[@]}"; do
  rpc_var="${chain^^}_RPC"
  forge script script/Deploy.s.sol \
    --rpc-url "${!rpc_var}" \
    --account deployer --broadcast --verify \
    --etherscan-api-key "$ETHERSCAN_API_KEY"   # API Etherscan V2 : une seule clé pour toutes les chaînes
done
```

---

## Sécurité — garde-fous obligatoires

| Risque | Mesure |
|---|---|
| Reentrancy | `ReentrancyGuard` d'OpenZeppelin sur toutes les fonctions `external` qui transfèrent de l'ETH |
| Overflow | Solidity ≥ 0.8 (built-in checks) ; éviter `unchecked` sauf optimisation validée |
| Access control | `Ownable2Step` (OZ) — éviter `Ownable` simple (transfert en 2 étapes) |
| Signature replay | Inclure `chainId` + `nonce` dans EIP-712 domain separator |
| Oracle manipulation | Prix : Chainlink ou TWAP long, jamais le prix spot d'un pool ; aléa : Chainlink VRF, jamais `block.timestamp` ni `block.prevrandao` |
| Proxy storage collision | UUPS : toujours héritage via `UUPSUpgradeable`, état initialisé dans `initialize()` (`initializer`), constructeur réduit à `_disableInitializers()`, disposition du storage vérifiée à chaque mise à jour |
| Front-running | Commit-reveal ou slippage tolerance explicite sur les swaps |
| Private key leak | Jamais de clé privée dans `.env` commité ; utiliser `--ledger` en mainnet |

---

## Anti-patterns fréquents

- **Ne jamais** utiliser `transfer()` ou `send()` pour envoyer de l'ETH — préférer `call{value:}("")` avec vérification du retour.
- **Ne pas** stocker des données volumineuses on-chain (coût gas prohibitif) — utiliser IPFS/Arweave + stocker uniquement le CID/hash.
- **Éviter** les boucles non bornées (`for (uint i = 0; i < array.length; i++)`) — risque de block gas limit.
- **Ne pas** exposer la clé privée dans les scripts front — les interactions sensibles passent toujours par le wallet utilisateur.
- **wagmi v1 est obsolète** — migrer vers v2 (API `useReadContract`/`useWriteContract` remplace `useContractRead`/`useContractWrite`).
- **ethers.js v5 est en maintenance** — préférer viem ou ethers.js v6 pour les nouveaux projets.
- **Ne pas** skipper la vérification du contrat sur Etherscan — les utilisateurs ne feront pas confiance à un proxy non vérifié.

---

## Bonnes pratiques 2026

- Utiliser **Solidity 0.8.25+** (MCOPY opcode, transient storage EIP-1153).
- Préférer **viem** à ethers.js pour la manipulation de types (bigint natif, ABI encoding type-safe).
- Activer **Slither** en CI pour l'analyse statique : `slither src/ --exclude-dependencies`.
- Utiliser **OpenZeppelin Contracts 5.x** (breaking changes vs 4.x : `Ownable` exige le propriétaire initial au constructeur ; `ERC20Permit` reste une extension à hériter).
- Pour les dApps DeFi : toujours tester avec un **fork mainnet** avant testnet pour avoir les vraies liquidités.
- **EIP-6963** (multi-wallet discovery) est supporté par wagmi v2 — activer pour une meilleure DX multi-wallet.
- Documenter toutes les adresses de contrat déployées dans un fichier `deployments/<chainId>.json` versionné.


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
