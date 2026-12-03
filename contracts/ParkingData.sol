// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Stores only the SHA-256 fingerprint of each parking reading.
/// The full record stays off-chain (data/records.json).
contract ParkingData {
    struct Record {
        string slotId;
        string dataHash;
        uint256 timestamp;
    }

    Record[] private records;

    event DataStored(uint256 indexed index, string slotId, string dataHash, uint256 timestamp);

    function storeData(string memory slotId, string memory dataHash) public {
        records.push(Record(slotId, dataHash, block.timestamp));
        emit DataStored(records.length - 1, slotId, dataHash, block.timestamp);
    }

    function getCount() public view returns (uint256) {
        return records.length;
    }

    function getRecord(uint256 index) public view returns (string memory, string memory, uint256) {
        require(index < records.length, "Index out of range");
        Record storage r = records[index];
        return (r.slotId, r.dataHash, r.timestamp);
    }
}
