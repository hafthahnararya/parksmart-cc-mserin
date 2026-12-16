# ParkSmart: presentation script

Five minutes including the live demo, pitched as a product: problem, solution, how it works, demo, why you can trust it, where it goes. Slides 1-8 are presented; 9-13 are backup for Q&A. Generated from docs/ParkSmart.pptx; the speaker notes carry the timing.

<!-- Slide number: 1 -->
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\parking.jpg](parking-lot)
ParkSmart
Free spots you can see. Records you can prove.
Local Simulation of IoT and Blockchain Integration · ISYS6289003 Collaborative Computing · BINUS University
Volleyball Legends   Artatama Hafthah · Tristan Ice Bradley · Edmund Maxwel · Randy Wayland

### Notes:
0:00–0:10. "We're Volleyball Legends. This is ParkSmart: free spots you can see, and parking records you can prove." (Background: replace with a real photo of the BINUS basement if you have one.)

<!-- Slide number: 2 -->
07:52, class at 08:00 — and every floor says full
07:52
B1 — full
Tristan's photo here
(in the BINUS basement)
"Aduh, B1 penuh."
07:55
B2 — full
"B2 juga?!"
07:59
B3 — one spot, far end
Eight minutes of circling.
08:04
Late for class
"Kalau aja ada app yang kasih tau slot mana yang kosong…"
No live view
No proof
Meet Tristan.
You only learn a floor is full by driving through it.
Parking records sit in a normal database. Anyone with access can edit them, and nobody would know.
2

### Notes:
0:10–0:40. "This is Tristan. Class at 08:00, it's 07:52. B1 full, B2 full, he finds the last spot in B3 and walks in late. Two problems: he can't see free spots before driving in, and even if campus kept records, a normal database can be edited without a trace."

<!-- Slide number: 3 -->
Meet ParkSmart — know where to park before you drive in
See free spots before you drive in
1
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\phone-screen.jpg](phone-screen)
A live count for every campus and floor, updated every few seconds.
Go straight to an empty bay
2
Pick a floor and see every spot, free or taken. No more circling B1 to B3.
Trust what the screen says
3
Every change gets a fingerprint locked on a blockchain, so nobody can quietly rewrite the record.
For drivers
For the campus
Less circling, fewer late arrivals.
Parking data nobody can quietly edit.
3

### Notes:
0:40–1:00. "So we built ParkSmart. Tristan opens it before he drives in: he sees which campus and which floor has space, and goes straight there. And because every update is locked on a blockchain, the campus gets parking data that nobody can quietly edit."

<!-- Slide number: 4 -->
How it works — from a car in a bay to a record nobody can change
1
2
3
4
5
A sensor sees the car
It reports in
We fingerprint it
Locked on a blockchain
You see it live
Measures the distance down to the floor. Short distance = a car.
Sends a small message every few seconds.
The reading gets a unique SHA-256 fingerprint.
Only the fingerprint is stored, and it can't be changed.
Free spots on the app, checked against the chain.
IoT sensor
MQTT
Node.js · SHA-256
Smart contract
Web dashboard
One real parking event, straight from our chain
The event
Its fingerprint
On the blockchain
Bekasi, spot F-14
ca677ab9…c0dc6dc5
Block 15716
free at 15:09
SHA-256, 64 characters
stored by our smart contract
4

### Notes:
1:00–1:35. "Five steps. A sensor in each bay measures the distance to the floor: short means a car. It reports over MQTT every few seconds. Our Node.js processor gives each change a SHA-256 fingerprint, and only that fingerprint goes into our smart contract on the blockchain. The app shows free spots and checks them against the chain. Here's one real event: spot F-14 in Bekasi went free, this is its fingerprint, and this is the block it's locked in."

<!-- Slide number: 5 -->
Live demo
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\dash-top.jpg](dashboard-screenshot)
What to watch for
Spots change live
1
108 sensors across three BINUS campuses
Open one record
2
its SHA-256 fingerprint and blockchain receipt
We edit a saved record by hand
3
the dashboard flags it as changed
The ParkSmart dashboard, all lots view
Backup if anything fails: the screen recording on the desktop.

### Notes:
1:35–3:35 (2 minutes). Before the session: Hardhat node, deploy, broker, sensor, processor and server already running; dashboard open in a tab. 1) Point at the free count and the floor bars moving. 2) Open the tamper-proof log, show one record's fingerprint and block receipt. 3) In the terminal run: node tools/tamper.js  then refresh the integrity check: one record turns red. 4) Run node tools/tamper.js again with the same index to put it back.

<!-- Slide number: 6 -->
Change one word — and the record gives itself away
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\dash-integrity.jpg](integrity-screenshot)
What we stored
After someone edits it
Spot F-14 is free
Spot F-14 is taken
Fingerprint
Fingerprint
edited
ca677ab9…c0dc6dc5
aed268ca…19ce3dc5
Matches the chain
Does not match
A normal database can be edited without a trace. Ours can't: the blockchain still holds the original fingerprint.
The app re-checks every saved record against the chain, live.
6

### Notes:
3:35–4:05. "That's what you just saw. One word changed, free to taken, and the fingerprint is completely different, so it no longer matches the one locked on the blockchain. A normal database would just show the edited version. Ours catches it."

<!-- Slide number: 7 -->
Where ParkSmart goes next — from our prototype to every BINUS lot
TODAY
NEXT
THEN
Working prototype
Pilot one floor
Every BINUS lot
108 simulated spots on 3 BINUS campuses, every change on a blockchain.
Real sensors on one basement floor at BINUS Anggrek.
All campuses, with a phone view drivers open before they arrive.
What we're solving on the way
A sensor can still be wrong
Who may write
The chain proves a record wasn't edited. A second sensor per bay will cross-check the first.
Only our processor should be allowed to store records on the chain.
7

### Notes:
4:05–4:30. "Today it's a working prototype: 108 simulated spots, three campuses, every change on a blockchain. Next, real sensors on one basement floor at Anggrek. Then every BINUS lot. Two things we're solving on the way: a blockchain can't tell if a sensor is wrong, so we'll cross-check with a second sensor, and we'll lock the contract so only our processor can write."

<!-- Slide number: 8 -->
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\parking.jpg](parking-lot)
07:52  ParkSmart: B1-07 is free. Tristan parks at 07:53.
Parking you can trust — block by block.
Thank you. Questions?
github.com/hafthahnararya/parksmart-cc-mserin

### Notes:
4:30–4:45. "Same Tristan, same 07:52. This time he knows B1-07 is free, and the record behind that number can be proven. Thank you." Q&A owners: architecture & MQTT ___ · contract ___ · hashing & testing ___ · dashboard & GitHub ___ (backup slides follow: architecture, data, tests, log, timeline).

<!-- Slide number: 9 -->
Backup: system architecture — every file and what it does
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\architecture.png](architecture-diagram)
9

### Notes:
Backup for Q&A. Not presented.

<!-- Slide number: 10 -->
Backup: what is stored where — one reading in three shapes
1 · MQTT message
2 · records.json (off-chain)
3 · ParkingData.sol (on-chain)
topic  parksmart/ata2026/bekasi/F/F-14
the full record + where it landed
only the fingerprint
{
  "slotId": "F-14",
  "occupied": false,
  "distanceCm": 228,
  "batteryPct": 88,
  "timestamp": "…"
}
{
  "index": 286,
  "record": {
    "slotId": "bekasi/F-14",
    "status": "free",
    "distanceCm": 228, … },
  "hash": "ca677ab9…",
  "txHash": "0x91de7d86…",
  "block": 15716
}
struct Record {
  string  slotId;
  string  dataHash;
  uint256 timestamp;
}

storeData(slotId, hash)
getCount()
getRecord(i)
event DataStored(…)
Sent every 5 s by sensor.js.
Written by processor.js.
Append-only: no update or delete.
10

### Notes:
Backup for Q&A. Why only the hash on-chain: cost, privacy, and the hash is enough to detect any change.

<!-- Slide number: 11 -->
Backup: test cases — expected vs result

| Test | How | Expected | Result |
| --- | --- | --- | --- |
| Sensors publish all spots | sensor.js on the local broker | 108 spots on the dashboard | Pass |
| Status change is stored | processor.js | One transaction + receipt | Pass |
| Untouched records verify | tools/verifyRecords.js | All hashes match the chain | Pass |
| Edited record is caught | tools/tamper.js, then verify | That record flagged as changed | Pass |
| Dashboard cannot write | eth_sendTransaction via /rpc | Refused (read-only proxy) | Pass |
| Chain can be read back | tools/verifyCountAndLast.js | getCount() and the last record returned | Pass |

11

### Notes:
Backup for Q&A. Re-run all checks the day before and confirm each still passes.

<!-- Slide number: 12 -->
Backup: the tamper-proof log — every change, with its blockchain receipt
![C:\Users\User\AppData\Local\Temp\claude\s\903955015838\scratchpad\deck\dash-log.jpg](log-screenshot)
12

### Notes:
Backup for Q&A.

<!-- Slide number: 13 -->
Backup: how we built it — checkpoint by checkpoint
Week 2
Week 5
Week 8
Week 11
Week 13
Case study, architecture, repo and branches
Hardhat and ParkingData.sol deployed locally
MQTT sensors and processor hashing to the chain
Dashboard, verification and tamper test
Final demo, documentation and slides
13

### Notes:
Backup for Q&A. DRAFT: check each week against the team's real checkpoint notes before presenting.
