# Blockchain-based political donation bonds

Solidity contracts and a Next.js DApp for political donation bonds: donors sign up, pass KYC and SEITD income checks by role-gated admins, and request bonds capped against their approved income; bonds can be transferred, redeemed by a beneficiary, cancelled, or reclaimed after expiry, and a read-only audit page shows the on-chain history. It runs on a local Hardhat chain.

## Prerequisites

Node.js 22, then:

```bash
npm ci --legacy-peer-deps
```

## Compile

```bash
npx hardhat compile
```

## Test

```bash
npx hardhat test
```

Test reports are written to `results/` (git-ignored). For the browser end-to-end test, run `npx playwright install chromium` once, then `npm run e2e` with ports 8545 and 3000 free.

## Deploy and seed

```bash
npm run chain    # terminal 1: local node, chain id 31337
npm run seed     # terminal 2: deploys the contracts and onboards the demo accounts
```

Seed a freshly started node only. The addresses are written to `ignition/deployments/chain-31337/deployed_addresses.json`, which the DApp reads.

## Run the DApp

Compile first (the DApp imports the generated ABIs), then:

```bash
npm run dev      # http://localhost:3000
```

In MetaMask, add the network *Hardhat Localhost* (RPC `http://127.0.0.1:8545`, chain id `31337`) and import the accounts below. After restarting the node, clear each account's activity data in MetaMask.

## Hardhat default test accounts

These private keys are public. **Never use them on a real network.**

| # | Address | Private key | Demo role | Opens |
|---|---------|-------------|-----------|-------|
| 0 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` | Deployer, owner of every contract: assigns roles, sets the SEITD donation cap | `/admin/owner` |
| 1 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` | KYCAdmin role: approves / rejects KYC | `/admin/kyc` |
| 2 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` | `0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` | SEITDAdmin role: approves / rejects SEITD income | `/admin/seitd` |
| 3 | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | `0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6` | Donor "Donor-2C91", KYC + SEITD approved (10 ETH capacity) | `/donor` |
| 4 | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | `0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a` | Beneficiary "Party A" | `/beneficiary` |
| 5 | `0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc` | `0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba` | Beneficiary "Party B" | `/beneficiary` |
| 6+ | any other Hardhat account | | unregistered: use `/signup` | `/signup` |

## License

MIT, see [LICENSE](LICENSE).
