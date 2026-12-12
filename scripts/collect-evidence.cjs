// Read-only evidence snapshot for the Pharos Track 1 boundary checks.
// Collects B4 (payer / sponsor / sender balances before and after each
// check) plus the live state the Day 3 run needs. No transactions, no
// signatures, no key files read. Run it before and after each Day 3 case
// and keep both outputs: node collect-evidence.cjs <label>
// Output: pretest/results/evidence-<label>.json
const { ethers } = require("ethers");
const fs = require("fs");

const RPC_URL = "https://atlantic.dplabs-internal.com";
const WARMUP = "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356";
const CORE = "0x78e4F60a08118F57b63f063bAC296cC38a4adA66";
const V3 = "0xe0b197c761645145E46da9cdEc6b257977C8b53C";
const V2 = "0x23A8D7248DBB9c877eBd6cF08715Ec1d97548204";
const REGISTRY = "0x6971878D08a820dCd2ac83a879752788aDE4F6C5";
const FEE = "0x40bB2Df078b35C29C2D9bda66A81142724114469";
const TARGET = "0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d";

const ACCOUNTS = JSON.parse(fs.readFileSync("../accounts.json", "utf8")).accounts;
const provider = new ethers.JsonRpcProvider(RPC_URL);
const feeAbi = ["function balanceOf(address) view returns (uint256)"];
const targetAbi = ["function minted(address) view returns (uint256)"];
const sponsorAbi = [
  "function quotaOf(address) view returns (uint256)",
  "function maxGas() view returns (uint256)",
];
const registryAbi = [
  "function lockedBalanceOf(address) view returns (uint256)",
  "function withdrawalOf(address) view returns (uint256)",
];

async function tryCall(label, fn) {
  try {
    return (await fn()).toString();
  } catch (e) {
    return "UNREADABLE: " + e.message.slice(0, 120);
  }
}

async function main() {
  const label = process.argv[2] || "snapshot";
  const out = { label, at: new Date().toISOString(), chainId: 688689 };
  out.block = await provider.getBlockNumber();
  const fee = new ethers.Contract(FEE, feeAbi, provider);
  const target = new ethers.Contract(TARGET, targetAbi, provider);
  const v3 = new ethers.Contract(V3, sponsorAbi, provider);
  const registry = new ethers.Contract(REGISTRY, registryAbi, provider);
  out.senders = {};
  for (const [name, a] of Object.entries(ACCOUNTS)) {
    out.senders[name] = {
      address: a.address,
      phrs: (await provider.getBalance(a.address)).toString(),
      nonce: await provider.getTransactionCount(a.address),
      fee: await tryCall("fee", () => fee.balanceOf(a.address)),
      minted: await tryCall("minted", () => target.minted(a.address)),
      quotaV3: await tryCall("quota", () => v3.quotaOf(a.address)),
    };
  }
  out.sponsors = {
    warmup: { address: WARMUP, phrs: (await provider.getBalance(WARMUP)).toString(), vaultLocked: await tryCall("vault", () => registry.lockedBalanceOf(WARMUP)) },
    core: { address: CORE, phrs: (await provider.getBalance(CORE)).toString(), vaultLocked: await tryCall("vault", () => registry.lockedBalanceOf(CORE)) },
    v3: { address: V3, phrs: (await provider.getBalance(V3)).toString(), vaultLocked: await tryCall("vault", () => registry.lockedBalanceOf(V3)), maxGas: await tryCall("maxGas", () => v3.maxGas()) },
    v2: { address: V2, phrs: (await provider.getBalance(V2)).toString(), vaultLocked: await tryCall("vault", () => registry.lockedBalanceOf(V2)) },
  };
  out.registry = { withdrawalV3: await tryCall("wd", () => registry.withdrawalOf(V3)), withdrawalV2: await tryCall("wd", () => registry.withdrawalOf(V2)) };
  const path = `results/evidence-${label}.json`;
  fs.writeFileSync(path, JSON.stringify(out, null, 2));
  console.log("wrote", path, "at block", out.block);
  console.log(JSON.stringify(out, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
