# ParkSmart

Smart parking with tamper-evident records. Simulated ultrasonic sensors publish each slot's status over MQTT.
A subscriber shows the lot live (in the terminal and in a web dashboard), and a relay hashes each reading
(SHA-256), keeps the full record off-chain (`data/records.json`) and stores only the hash on a local Hardhat chain.
The verifier recomputes the hashes and flags any record that was edited after saving.

Verification proves a record was not changed after saving. It does not prove the sensor read the slot correctly.

**Full technical documentation** (architecture diagram, data structures, implementation stages 1-6, test cases):
[docs/DOCUMENTATION.md](docs/DOCUMENTATION.md)

## Data flow

    sensor.js ──MQTT──► parksmart/ata2026/#
                          ├─► subscriber.js   terminal view
                          ├─► server.js       web dashboard  http://localhost:3000
                          └─► processor.js    SHA-256 ──► ParkingData contract (Hardhat)

The simulation covers 3 BINUS campuses with floors or lot sections (108 spots), defined in `src/lotLayout.js`:
BINUS Anggrek (Basement 1-3), BINUS Bekasi (Front / Rear lot) and BINUS Alam Sutera (Level P1, P2, Rooftop).
The floor layouts and spot counts are simulated, not the campuses' real parking.
Add a lot or a floor there and every part (sensor, subscriber, dashboard, processor) picks it up.

Topics (settings in `src/mqttConfig.js`):

| Topic | Payload |
|---|---|
| `parksmart/ata2026/<lotId>/<zoneId>/<slotId>` | `{ lotId, zoneId, slotId, occupied, distanceCm, batteryPct, timestamp }` |
| `parksmart/ata2026/<lotId>/summary`           | `{ lotId, totalSlots, occupiedCount, availableCount, zones, timestamp }` |

On-chain, a spot is identified as `<lotId>/<slotId>`, for example `anggrek/B1-07`.

The default broker (HiveMQ) is public. To use your own topic, set the same `BASE_TOPIC` for every process,
for example `BASE_TOPIC=parksmart/myteam` (PowerShell: `$env:BASE_TOPIC="parksmart/myteam"`).

## Requirements
- Node.js 18 or newer (`node -v`) and npm
- Git, to clone the repository
- No MetaMask, wallet or internet blockchain: everything runs on your own laptop

## Setup (once)
    git clone https://github.com/hafthahnararya/parksmart-cc-mserin
    cd parksmart-cc-mserin
    npm install

## Quick start: everything in one terminal
    npm run demo

This compiles the contract, then starts a local MQTT broker, the Hardhat node, deploys the contract,
and starts the processor, the sensors and the dashboard. Every line is labeled with the process it came from.
When it prints **Ready**, open http://localhost:3000. Press Ctrl+C to stop everything.

To use the public HiveMQ broker instead of the local one: PowerShell `$env:DEMO_BROKER="public"; npm run demo`.
Ports can be changed with `PORT` (dashboard), `MQTT_PORT` and `HARDHAT_PORT`.

## Run step by step (one terminal each, to show each part of the data flow)
Keep each terminal open; start them in this order.

    npm run compile      # 0. compile the contract (once, and after editing ParkingData.sol)
    npm run node         # 1. local Hardhat chain (keep running)
    npm run deploy       # 2. deploy the contract (writes config/contractInfo.json)
    npm run sensor       # 3. simulated sensors for every lot and floor
    npm run processor    # 4. relay: MQTT -> SHA-256 -> on-chain
    npm run dashboard    # 5. web dashboard at http://localhost:3000
    npm run subscriber   # (optional) the same live data in the terminal, per floor
    node subscriber.js anggrek # (optional) every spot of one lot

Offline demo with a local MQTT broker instead of the public HiveMQ one: run `npm run broker` first, then set
`BROKER_URL=mqtt://localhost:1883` in every terminal (PowerShell: `$env:BROKER_URL="mqtt://localhost:1883"`).
Use the local broker for the class demo: campus Wi-Fi can block the public broker.

Restarting `npm run node` resets the chain, so run `npm run deploy` again.
The processor stores a reading only when a slot changes status; set `STORE_ALL=1` to store every reading.

## Troubleshooting
| What you see | Why | Fix |
|---|---|---|
| Dashboard shows "-" for block and records, or "Tamper-proof log offline" | The Hardhat node is not running, or the contract is not deployed on it | Start `npm run node`, then `npm run deploy` (or use `npm run demo`) |
| Dashboard does not load at all, or shows no data | `index.html` was opened directly from the folder | Open http://localhost:3000 instead; the page needs `server.js` |
| `Cannot find native binding` when starting Hardhat | npm skipped Hardhat's native package, or Windows blocked it | Delete `node_modules` and `package-lock.json`, run `npm install` again. If the error stays and Node says *"An Application Control policy has blocked this file"*, Windows Smart App Control is blocking Hardhat's native file: ask the owner of the laptop how to allow it, or run on another laptop |
| `Port 8545 / 1883 / 3000 is already in use` | ParkSmart (or another app) is already running | Stop it in its terminal with Ctrl+C, or choose another port (see Quick start) |
| `No contract at 0x...` or `ABI file not found` | The chain was restarted, or the contract was never compiled | `npm run compile`, then `npm run deploy` |
| "Waiting for the first car" never changes | Sensor and dashboard use different brokers or topics | Give every terminal the same `BROKER_URL` and `BASE_TOPIC`, or use `npm run demo` |
| `Cannot find module ...` | Dependencies are not installed | `npm install` |

## Dashboard
Written so someone without a tech background can read it.
- Locations: an "All lots" overview (free spots per location and floor), or one lot with every spot, floor by floor
- What just happened: cars arriving and leaving, records saved to the log, and warnings when a record was edited
- How busy is it: the share of spots in use over time, for the selected location
- Latest sensor message, explained in one sentence
- Tamper-proof log (on-chain records) and the change check (off-chain record vs on-chain hash)
- Technical details (MQTT topic, contract, block) are folded away at the bottom
- Light / dark theme button (top right); the first visit follows the system setting, then the choice is remembered

## Verify and demo tampering
    node tools/verifyCountAndLast.js   # count + last on-chain record
    npm run verify                     # Verified N/N
    npm run tamper                     # edit a saved record
    npm run verify                     # TAMPER ALERT for that record (also shown in the dashboard)

## Layout
- `contracts/ParkingData.sol` - `storeData(string,string)`, `getCount()`, `getRecord(uint256)`
- `scripts/deploy.js` - deploys and writes the address to `config/contractInfo.json`; `scripts/demo.js` - starts everything (`npm run demo`)
- `broker.js` - optional local MQTT broker (Aedes); `sensor.js` - sensor simulator; `subscriber.js` - terminal view; `processor.js` - relay; `server.js` + `public/` - dashboard
- `src/` - shared MQTT config, contract client, hashing, off-chain store; `tools/` - verifiers
