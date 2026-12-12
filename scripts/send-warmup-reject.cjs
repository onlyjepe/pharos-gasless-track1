// Send an intentionally failing sponsored tx through the warmup sponsor.
// The call itself reverts on-chain (FeeToken.mint from a non-owner), so the
// receipt should be status 0 while the sender still pays 0 gas.
// Usage: node send-warmup-reject.cjs <senderKeyFile>
const fs = require("fs");
const { ethers } = require("ethers");
const { senderDigest } = require("./sponsored.cjs");
const RPC_URL = "https://atlantic.dplabs-internal.com";
const CHAIN_ID = 688689;
const WARMUP = "0x0873E89858D3B08da1B7Bd63a8846a12FfdB1356";
const FEE = "0x40bB2Df078b35C29C2D9bda66A81142724114469";
const provider = new ethers.JsonRpcProvider(RPC_URL);
async function main() {
  const keyFile = process.argv[2];
  const senderKey = fs.readFileSync(keyFile, "utf8").trim();
  const sender = new ethers.Wallet(senderKey).address;
  const nonce = await provider.getTransactionCount(sender);
  const before = await provider.getBalance(sender);
  // FeeToken.mint(address,uint256) — onlyOwner, so this call reverts.
  const mintData = new ethers.Interface(["function mint(address to, uint256 amount)"]).encodeFunctionData("mint", [sender, 1000000000000000000n]);
  const tx = {
    chainId: CHAIN_ID, nonce,
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: 1000000000n,
    gasLimit: 150000n,
    to: FEE, value: 0n, data: mintData, accessList: [],
    payer: WARMUP, payerData: "0x",
  };
  const sDigest = senderDigest(tx);
  const sig = new ethers.SigningKey(senderKey).sign(sDigest);
  const ri = (x) => { const n = BigInt(x); return n === 0n ? "0x" : ethers.toBeHex(n); };
  const raw = ethers.concat(["0x53", ethers.encodeRlp([ri(tx.chainId), ri(tx.nonce), ri(tx.maxPriorityFeePerGas), ri(tx.maxFeePerGas), ri(tx.gasLimit), tx.to, ri(tx.value), tx.data, tx.accessList, tx.payer, tx.payerData, ri(sig.yParity), sig.r, sig.s])]);
  console.log("sender:", sender, "nonce:", nonce);
  console.log("sender PHRS before:", before.toString());
  console.log("txHash:", ethers.keccak256(raw));
  try {
    const sentHash = await provider.send("eth_sendRawTransaction", [raw]);
    console.log("sent, hash:", sentHash);
    const receipt = await provider.waitForTransaction(sentHash, 1);
    console.log("receipt status:", receipt.status, "gasUsed:", receipt.gasUsed.toString(), "block:", receipt.blockNumber);
    console.log("logs:", receipt.logs.length);
    const after = await provider.getBalance(sender);
    console.log("sender PHRS after:", after.toString());
  } catch (e) {
    console.log("SEND FAILED:", e.message.slice(0, 300));
    const after = await provider.getBalance(sender);
    console.log("sender PHRS after:", after.toString());
  }
}
main();
