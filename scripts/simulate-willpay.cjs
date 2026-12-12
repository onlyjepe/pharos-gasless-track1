// Simulate willPay on MY TargetedSponsor (v3) for each boundary case,
// via eth_call. This proves the policy logic on-chain even though the
// SponsorRegistry water level blocks live sponsored txs through this
// sponsor with sim-account funds (the real A/B/C funding pool unblocks it).
const { ethers } = require("ethers");
const provider = new ethers.JsonRpcProvider("https://atlantic.dplabs-internal.com");
const SPONSOR = "0xe0b197c761645145E46da9cdEc6b257977C8b53C";
const FEE = "0x40bB2Df078b35C29C2D9bda66A81142724114469";
const TARGET = "0xd06dB5794b87CB44e68Ac9a17bcFBa096BaDF32d";
const B = "0x60969991068f70aF8dD16D02BAE28cD646E2cf75";
const A = "0xa8c063b95b77a1073bD0935Ea99d7C921b7E1fAa";
const iface = new ethers.Interface([
  "function willPay((uint256,address,uint64,uint64,uint256,uint256,(address,uint256,bytes)[],bytes)) returns (bool)",
  "function quotaOf(address) view returns (uint256)",
  "function spentOf(address) view returns (uint256)",
]);
const coder = ethers.AbiCoder.defaultAbiCoder();
function voucher(v) {
  return coder.encode(
    ["tuple(address,address,uint256,uint256,uint64,uint256,bytes32,bytes)"],
    [[v.origin, v.feeCurrency, v.feeAmount, v.gasLimit, v.expiry, v.nonce, v.salt, v.metadata]]
  );
}
function ctxFor(sender, v, gasLimit) {
  const mintData = "0xa0712d68" + coder.encode(["uint256"], [1]).slice(2);
  return [688689, sender, 1, gasLimit, 1000000000, 0, [[TARGET, 0, mintData]], voucher(v)];
}
async function runCase(name, sender, v, gasLimit) {
  const data = iface.encodeFunctionData("willPay", [ctxFor(sender, v, gasLimit)]);
  try {
    const out = await provider.call({ to: SPONSOR, data, from: sender });
    const ok = iface.decodeFunctionResult("willPay", out)[0];
    console.log(name, "=> willPay returned", ok);
  } catch (e) {
    // Revert reason: the error data holds the custom error selector.
    const msg = e.message || "";
    const m = msg.match(/0x[0-9a-fA-F]{8}/);
    console.log(name, "=> REVERT", m ? m[0] : msg.slice(0, 120));
  }
}
(async () => {
  const now = Math.floor(Date.now() / 1000);
  const base = { origin: B, feeCurrency: FEE, feeAmount: ethers.parseEther("0.002"), gasLimit: 150000n, expiry: now + 3600, nonce: 101n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-control")), metadata: "0x" };
  await runCase("control (valid)", B, base, 150000);
  await runCase("bad feeCurrency", B, { ...base, feeCurrency: "0x0000000000000000000000000000000000000001", nonce: 102n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-badcur")) }, 150000);
  await runCase("fee too low", B, { ...base, feeAmount: ethers.parseEther("0.0005"), nonce: 103n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-lowfee")) }, 150000);
  await runCase("expired", B, { ...base, expiry: now - 60, nonce: 104n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-exp")) }, 150000);
  await runCase("over gas limit", B, { ...base, gasLimit: 400000n, nonce: 105n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-gas")) }, 400000);
  await runCase("A no quota", A, { ...base, origin: A, nonce: 106n, salt: ethers.keccak256(ethers.toUtf8Bytes("sim-a")) }, 150000);
  console.log("quota B:", (await provider.call({ to: SPONSOR, data: iface.encodeFunctionData("quotaOf", [B]) })).toString());
  console.log("quota A:", (await provider.call({ to: SPONSOR, data: iface.encodeFunctionData("quotaOf", [A]) })).toString());
})();
