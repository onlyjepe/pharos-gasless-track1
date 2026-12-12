// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

// DemoTarget — the thing a sponsored call actually does.
//
// It is deliberately boring: a mint that records a balance and emits an
// event. The point of the demo is the sponsorship around the call, not
// the call itself, so the target does the least it can while still being
// a real contract with a real method to allowlist.
contract DemoTarget {
    mapping(address => uint256) public minted;

    event Minted(address indexed who, uint256 amount);

    function mint(uint256 amount) external {
        minted[msg.sender] += amount;
        emit Minted(msg.sender, amount);
    }
}
