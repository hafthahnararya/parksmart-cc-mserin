# ParkSmart - Hardhat part

Tamper-evident parking records. A sensor reading is hashed (SHA-256), the full record is kept off-chain
(`data/records.json`), and only the hash is stored on a local Hardhat chain. The verifier recomputes the hash
and flags any record that was edited after saving.

Verification proves a record was not changed after saving. It does not prove the sensor read the slot correctly.

## Setup
    npm i

## Run (4 terminals)
    npm run node        # 1. local Hardhat chain
    npm run compile     # 2. compile, then deploy (auto-updates config/contractInfo.json)
    npm run deploy
    npm run processor   # 3. relay: MQTT -> hash -> store on-chain
    npm run sim         # 4. simulated HC-SR04 sensors for 10 slots

Restarting `npm run node` resets the chain, so run `npm run deploy` again.
The default MQTT topic is public (HiveMQ). Set your own with `TOPIC=your/unique/topic` for both processor and sim.

## Verify and demo tampering
    node tools/verifyCountAndLast.js   # count + last on-chain record
    npm run verify                     # Verified N/N
    npm run tamper                     # edit a saved record
    npm run verify                     # TAMPER ALERT for that record

## Layout
- `contracts/ParkingData.sol` - `storeData(string,string)`, `getCount()`, `getRecord(uint256)`
- `scripts/deploy.js` - deploys and writes the address to `config/contractInfo.json`
- `processor.js` - relay service; `sensorSim.js` - sensor simulator
- `src/` - contract client, hashing, off-chain store; `tools/` - verifiers

## Push to GitHub
    git init
    git add .
    git commit -m "ParkSmart Hardhat: contract, relay, verifier"
    git branch -M main
    git remote add origin https://github.com/<username>/<repo>.git
    git push -u origin main
