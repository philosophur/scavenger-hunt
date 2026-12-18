# Administrator Guide

Open `admin.html` (enter the configured `adminPasscode` if enabled).

## 1. Preparing a Game (`SETUP`)
- **Permanent Stations (50)**: Open the **Stations (50)** tab. Each station `#1`–`#50` has a permanent 6-character QR token. Add physical location descriptions (admin-only; never shown to players) and click **Save Desc**.
- **QR Codes**: Click **QR Code** on any station to preview/download its PNG, or click **Download All 50 QRs (Printable)** to generate a printable HTML sheet of all 50 station QR codes.
- **Questions**: Open the **Questions** tab. Enter **Challenge Question**, **Answer Hint**, **Expected Answer**, and **Points**, optionally select a station, and click **Save Question**. Duplicate questions trigger a confirmation warning with an explicit override option.
- **Assigning Stations**: In **Stations (50)**, choose a question from the station's dropdown and click **Apply** (confirm if replacing or unassigning).
- **Teams**: Open **Teams & Players** and create teams. Players cannot create teams themselves.

## 2. Opening Registration (`REGISTRATION`)
- Go to **Lifecycle & Results** and click **Open Registration**.
- Share the registration link (`register.html`) or click **Registration QR** in **Teams & Players** to display a scannable QR code.
- Players enter their name and select an existing team. You can rename teams or remove player registrations at any time.

## 3. Running the Game (`LIVE`)
- Click **Start Game** (requires confirmation). Toggle **Allow late registration during LIVE** as needed.
- Monitor progress on `scoreboard.html` (click **Presentation Mode** for TV/projector displays).

## 4. Finishing, Exporting & Resetting (`FINISHED`)
- Click **Finish Game** (requires confirmation) to lock submissions and show the **FINAL SCOREBOARD**.
- Use **Export Game Results (CSV)** for individual sheets (`Team Rankings`, `Players`, `Solves`, `Answer Attempts`, `Activity History`, `Stations & Questions`) or **Complete Results Bundle**.
- Click **Reset Game** (requires confirmation) to archive the completed game into `gameHistory`, clear players/solves/attempts/activity, and return to `SETUP` while preserving all 50 permanent station QR codes (and preserving questions unless **Also clear questions and station assignments on reset** is checked).
