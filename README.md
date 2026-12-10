# ParkSmart

Smart parking with tamper-evident records. Simulated ultrasonic sensors publish each slot's status over MQTT.
A subscriber shows the lot live (in the terminal and in a web dashboard), and a relay hashes each reading
(SHA-256), keeps the full record off-chain (`data/records.json`) and stores only the hash on a local Hardhat chain.
The verifier recomputes the hashes and flags any record that was edited after saving.

Verification proves a record was not changed after saving. It does not prove the sensor read the slot correctly.

## Data flow

    sensor.js ──MQTT──► parksmart/ata2026/lot-A/#
                          ├─► subscriber.js   terminal view
                          ├─► server.js       web dashboard  http://localhost:3000
                          └─► processor.js    SHA-256 ──► ParkingData contract (Hardhat)

Topics (settings in `src/mqttConfig.js`):

| Topic | Payload |
|---|---|
| `parksmart/ata2026/lot-A/<slotId>` | `{ lotId, slotId, occupied, distanceCm, batteryPct, timestamp }` |
| `parksmart/ata2026/lot-A/summary`  | `{ lotId, totalSlots, occupiedCount, availableCount, timestamp }` |

The default broker (HiveMQ) is public. To use your own topic, set the same `BASE_TOPIC` for every process,
for example `BASE_TOPIC=parksmart/myteam` (PowerShell: `$env:BASE_TOPIC="parksmart/myteam"`).

## Setup
    npm i
    npm run compile

## Run (one terminal each)
    npm run node         # 1. local Hardhat chain (keep running)
    npm run deploy       # 2. deploy the contract (writes config/contractInfo.json)
    npm run sensor       # 3. simulated sensors for 6 slots
    npm run processor    # 4. relay: MQTT -> SHA-256 -> on-chain
    npm run dashboard    # 5. web dashboard at http://localhost:3000
    npm run subscriber   # (optional) the same live data in the terminal

Restarting `npm run node` resets the chain, so run `npm run deploy` again.
The processor stores a reading only when a slot changes status; set `STORE_ALL=1` to store every reading.

## Dashboard
- Parking slots: free/occupied per slot, distance and battery, plus the lot summary
- Latest sensor reading and MQTT connection status (green dot = data in the last 10 s)
- Distance chart of the last 30 readings
- On-chain records with an integrity check against the off-chain copy

## Verify and demo tampering
    node tools/verifyCountAndLast.js   # count + last on-chain record
    npm run verify                     # Verified N/N
    npm run tamper                     # edit a saved record
    npm run verify                     # TAMPER ALERT for that record (also shown in the dashboard)

## Layout
- `contracts/ParkingData.sol` - `storeData(string,string)`, `getCount()`, `getRecord(uint256)`
- `scripts/deploy.js` - deploys and writes the address to `config/contractInfo.json`
- `sensor.js` - sensor simulator; `subscriber.js` - terminal view; `processor.js` - relay; `server.js` + `public/` - dashboard
- `src/` - shared MQTT config, contract client, hashing, off-chain store; `tools/` - verifiers
