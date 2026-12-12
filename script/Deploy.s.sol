// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Script.sol";
import "../src/TargetedSponsor.sol";
import "../src/DemoTarget.sol";
import "../src/FeeToken.sol";

// Deploys the sponsor, the demo target and the fee token, then wires them
// together. Run from target-sponsor/:
//
//   forge script script/Deploy.s.sol --rpc-url https://atlantic.dplabs-internal.com --broadcast
//
// The deployer key is read from ../wallets/sim-c.key (account C). It is
// never printed, never committed, and the script only uses it to sign.
contract Deploy is Script {
    // Simulated A/B/C accounts, see ../accounts.json.
    address constant ORIGIN_B = 0x60969991068f70aF8dD16D02BAE28cD646E2cf75;
    address constant ORIGIN_C = 0xd004fa44083BA6A13128b0006489Fa58E64f62Bc;

    function run() external {
        uint256 pk = uint256(vm.parseBytes32(vm.readFile("../wallets/sim-c.key")));

        vm.startBroadcast(pk);

        FeeToken fee = new FeeToken();
        DemoTarget target = new DemoTarget();
        TargetedSponsor sponsor = new TargetedSponsor();

        // Only DemoTarget.mint is sponsored, nothing else.
        sponsor.setAllowed(address(target), DemoTarget.mint.selector, true);
        sponsor.setFeeCurrency(address(fee), true);
        sponsor.setFeeBounds(0.001 ether, 0.01 ether);
        sponsor.setMaxGas(300_000);

        // B and C each get quota for the live boundary tests.
        sponsor.setQuota(ORIGIN_B, 0.1 ether);
        sponsor.setQuota(ORIGIN_C, 0.1 ether);

        // Fund B and C with fee tokens so they can pay feeAmount.
        fee.mint(ORIGIN_B, 1 ether);
        fee.mint(ORIGIN_C, 1 ether);

        vm.stopBroadcast();

        console.log("deployer:", vm.addr(pk));
        console.log("fee token:", address(fee));
        console.log("target:", address(target));
        console.log("sponsor:", address(sponsor));
    }
}
