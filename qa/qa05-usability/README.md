# QA-05 Usability test kit

**Scenario (design section 3.3):** first-time student users, each on a typical phone browser, try to
**join an open queue and say their position**, without coaching or help.
**Target:** at least **8 of 10** join and correctly state their position **within 60 s** without
assistance, and **nobody creates a second active ticket**. With fewer than 10 participants, at least 5
are needed, and the result is reported as **indicative only**.

## What is in this folder

| File | Used by | Purpose |
|---|---|---|
| `task-sheet.md` | participant | The only instruction the participant gets. Print one copy, or show it on a card. |
| `observation-form.md` | observer | One printed form per participant. No names, no personal data. |
| `timer.html` | observer | Stopwatch page; open it from disk in any browser. It builds the CSV rows for you. |
| `results-template.csv` | team | Copy to `results.csv` and add one row per participant. |
| `ticket-checks.csv` | script | Written by `npm run qa:05:prepare`: what the database shows after each participant. |

## Before the session (once)

1. Start the system: `docker compose up -d` and check `http://localhost:3000` shows the sign-in page.
2. Let phones reach the laptop (same Wi-Fi network):
   - Find the laptop's address: `ipconfig` → "IPv4 Address", for example `192.168.1.23`.
   - Allow port 3000 through Windows Firewall (run PowerShell as administrator, once):
     `New-NetFirewallRule -DisplayName "QueueFlow demo" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow`
   - On a phone, open `http://192.168.1.23:3000` and check the sign-in page appears.
   - The cookie works over plain http on the LAN because `COOKIE_SECURE` is `false` by default (demo setting
     only; see the auth ADR).
3. Copy `results-template.csv` to `results.csv`.

## For each participant (about 3 minutes)

1. **Prepare the queue:** `npm run qa:05:prepare -- --participant P01` (use P01, P02, ...).
   - It first records what the database shows for the previous participant (tickets created, active
     tickets) in `ticket-checks.csv`.
   - Then it resets the queue and puts 2-4 other students in front.
   - It prints the **correct answer for the observer only**. Do not show the screen to the participant.
2. Give the participant a phone with the sign-in page open (or their own phone with the address) and the
   task sheet. Say only: "Please read the card and do the task. Tell me when you are done."
3. In `timer.html`, **start the timer when the participant touches the phone** and **stop it when they say
   their position out loud**.
4. Do **not** help, point or hint. If the participant asks, say "Please do what you think is right."
   If they are stuck for more than 60 s or ask for help twice, give help, and mark **assisted = yes**.
5. Fill in the observation form, add the row from `timer.html` to `results.csv`.

After the **last** participant run `npm run qa:05:prepare -- --finish` once, so their ticket check is also
recorded.

## After the session

```powershell
npm run qa:05
```
This reads `qa/qa05-usability/results.csv` and `ticket-checks.csv` and prints `target | measured | PASS/FAIL`
(or "indicative" with 5-9 participants), and saves the result in `qa/results/`.

## Rules for honest results

- Only real participants. Never add, change or "round" rows. A participant who fails is a result.
- First-time users only: people who have not seen QueueFlow before (not team members).
- No coaching before the task. You may say what QueueFlow is in one sentence: "an app to join a queue
  from your phone".
- Record every error you see (wrong button, back button, confusion), even if they recover.
