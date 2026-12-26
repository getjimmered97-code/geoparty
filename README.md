# Geoparty

A party trivia game that plays like a Jackbox game:

- **The TV**: a computer plugged into the TV runs the game and shows the room code, the board, the clues, the answers and a leaderboard between questions.
- **The host's phone**: a remote with all the controls (pick clues, unlock buzzers, mark answers right or wrong).
- **Everyone else's phone**: their score, their place and a big buzzer.

Buzzes are ranked by **reaction time**: how fast each person pressed after the buzzer unlocked *on their own phone*. When you tap Unlock doesn't matter, only when their phone actually showed it, so a slow phone or a Wi-Fi hiccup doesn't cost anyone the buzz.

It's a static site (`index.html`, `style.css`, `app.js`, `firebase-config.js`) plus a free **Firebase Realtime Database** that passes messages between the TV and the phones. Nobody needs an account: every device signs in to Firebase anonymously in the background.

## Firebase setup (one time, about 10 minutes)

1. **Create a project.** Go to [console.firebase.google.com](https://console.firebase.google.com), click **Create a project**, and name it (for example `geoparty`). You can turn off Google Analytics. The free **Spark** plan is all you need.
2. **Turn on anonymous sign-in.** Go to **Security → Authentication** (click **Get started** if asked), open the **Sign-in method** tab, choose **Anonymous**, switch it on, and save.
3. **Create the database.** Go to **Databases & Storage → Realtime Database**, click **Create database**, pick a location near you, choose **Start in locked mode**, and click **Enable**.
4. **Add the rules.** On the Realtime Database page, open the **Rules** tab. Delete what's there, paste in everything from `database.rules.json`, and click **Publish**.
5. **Register the website.** Click the gear icon → **Project settings**. Under **Your apps**, click the **</>** (Web) icon, give it a nickname like `Geoparty`, leave Firebase Hosting unticked, and click **Register app**. Firebase shows a `firebaseConfig` block.
6. **Fill in `firebase-config.js`.** Copy the `apiKey`, `authDomain`, `databaseURL`, `projectId` and `appId` values into this repo's `firebase-config.js`, replacing the `PASTE_…` text. If the block has no `databaseURL`, copy it from the top of the Realtime Database page (it looks like `https://geoparty-xxxx-default-rtdb.firebaseio.com`).
7. **Allow your site.** Go to **Security → Authentication → Settings → Authorized domains**, click **Add domain**, and add your site's domain, for example `yourname.github.io` (no `https://`).
8. **Upload `firebase-config.js`** to your GitHub repo along with the other files.

The values in `firebase-config.js` aren't secret: anyone who opens the site can see them, which is normal for Firebase. What keeps games safe are the rules from step 4. They only let the TV computer run its room, only let each phone write its own name and buzz, and only let a phone with the right host PIN send host commands.


## Deploy

### GitHub Pages
1. Create a new repository on GitHub (for example `geoparty`).
2. Upload `index.html`, `style.css`, `app.js`, `firebase-config.js` (filled in), `database.rules.json` and this README to the root of the repo (**Add file → Upload files**).
3. Go to **Settings → Pages**, set **Source** to *Deploy from a branch*, choose `main` and `/ (root)`, and save.
4. After a minute the game is at `https://<your-username>.github.io/geoparty/`.

### Vercel
Import the same repo at vercel.com (**Add New → Project**), keep the framework preset as **Other**, and deploy. No build command is needed. You can also run `npx vercel` inside this folder.

## Game night

1. **On the TV computer**, open the site and choose **Start on this screen**. The lobby shows the site's address and a **4-digit room code** for players, plus a smaller **host code**: a QR code and a 6-digit host PIN for your phone. Press **Full screen** in the bar at the bottom.
2. **On your phone**, scan the host QR code. Or open the site, choose **Host remote**, and type the room code and the 6-digit host PIN. The host code hides itself once your remote connects. Use **Show host code** to bring it back.
3. **Players** go to the address on the TV, choose **Join as a player**, and type the 4-digit code and their name. Their names pop up on the TV.
4. On your remote, choose the game and press **Start game**. The board appears on the TV.
5. Tap a clue on your remote. It fills the TV. Read it aloud, then press **Unlock buzzers**. The TV's frame lights up, and players' buzzers turn red.
6. Your remote lists buzzes fastest-first, in seconds. The TV waits for slower phones before the fastest player's name pops up: at least 2.5 s after the first buzz, longer for any phone whose unlock arrived late (your remote says who it's waiting for), and never more than 6 s. If everyone has buzzed, it shows right away. Below the buzzes, your remote lists how long the unlock took to reach each phone (a round trip from the TV to the phone and back), with slow phones (1 s or more) in gold. That delay isn't counted in anyone's buzz time.
   - ✓ adds the points. The TV shows the answer and then the **leaderboard**.
   - ✗ takes the points away and puts that player out for this clue. The next-fastest moves to the top, and anyone who hasn't buzzed can still buzz.
   - **Pressing early costs points:** every press before the unlock takes $100 off that player's score. It also delays their buzzer by ¼ second once it unlocks, like the real show. Your remote shows who pressed early and how many times.
   - **No one, reveal** shows the answer without changing scores.
7. **Back to the board** for the next clue.
8. **Daily Doubles:** when you pick one, the TV flashes "Daily Double!" and your remote asks who answers (it suggests whoever got the last clue right). That player types a wager on their phone: at least $5, and up to their score or the round's top clue value, whichever is higher. You can also type it in for them. Then the clue appears with no buzzers; you mark their spoken answer ✓ or ✗ to add or subtract the wager.
9. **Round 2:** when Round 1 is done, tap **Start Round 2**. The TV shows a Round 2 splash, then the new board. Scores carry over.
10. **Final Geoparty:** tap **Go to Final Geoparty**. The TV shows the category and everyone wagers on their phone, from $0 up to their score (players at $0 or below can only wager $0, but still answer). Tap **Show the Final clue**: the clue appears with a 30-second bar and everyone types a response. Tap **Reveal responses**, then go player by player, lowest score first: **Show** puts their response on the TV, then ✓ or ✗ reveals their wager and new score. **Show correct response on TV** when you like, then **Final scores** crowns the champion.
11. **Play again** goes back to the lobby with scores reset.
12. **Players and scores** on your remote lets you type any player's score directly for corrections (tap it, type the new total, press Enter), and ✕ to remove a player.

## Making games

Games are saved **on the TV computer**, in that browser. Open **Games** from the home page or from the bar at the bottom of the TV screen.

- **New game → Type or paste clues** is the quickest. Start each category with `#`, then one clue per line:
  ```
  # Family Pets
  This dog chewed Grandma's slippers | Who is Biscuit?
  Our first goldfish was named this | What is Bubbles?

  # Road Trips
  300 | We got lost here in 2019 | What is Moab?
  ```
  Values count up from $200 by themselves, or put your own first. A game can have as many categories as you like, with up to 6 clues each. The TV board shrinks its text to fit, and the remote's board scrolls sideways when there are lots.
- You can also start from a **blank board** or a **copy of the sample**.
- **Rounds:** the editor has **Round 1**, **Round 2** and **Final** tabs. Round 2 and the Final are optional: click **Set up Round 2** or **Add a Final** to turn them on. Games without them simply skip that part.
- **Daily Doubles:** tick **Daily Double** on any clue. Only your remote marks those squares (with "DD"); the TV board looks normal until one is picked.
- In the text format, `## Round 2` and `## Final` start those sections, and `[DD]` at the start of a clue makes it a Daily Double:
  ```
  # Pets
  200 | Our dog's name | What is Biscuit?
  400 | [DD] Our cat's name | What is Mittens?

  ## Round 2
  # Food
  400 | Grandma's famous pie | What is pecan?

  ## Final
  # Family History
  Grandma and Grandpa met in this city | What is Denver?
  ```
- **Photo clues:** on the edit page, every clue has **Add photo**. The photo fills the TV when the clue is picked, with any clue text underneath, and your remote shows a small copy next to the answer. Photos are shrunk when you add them and saved on the TV computer. **Export** puts them inside the game file, so they move with it. JPG and PNG work everywhere. iPhone HEIC photos may need converting first.
- Each game has **Play this on the TV**, **Edit**, **Duplicate**, **Export** and **Delete**. On the edit page, **Edit as text** shows the whole game in the text format above.
- You can also switch games from your remote while in the lobby.
- To move games to another computer, **Export** them there and **Import file** on the new one.

## Good to know

- **How it connects:** the TV and every phone talk through your Firebase database, over the normal internet. It works on any Wi-Fi or on cellular data, and phones don't need to be on the same network as the TV.
- **Free plan limits:** Firebase's free plan allows 100 devices connected at once, far more than a family game needs.
- **Keep the TV tab open.** If it does reload, the game, scores and room code come back, and phones reconnect by themselves.
- **Phones can refresh too.** Players rejoin with the same name and score, and the remote reconnects with the saved PIN.
- **If something won't connect,** the screen says why in plain words: a missing setting in `firebase-config.js`, anonymous sign-in turned off, rules not published, or a wrong room code. Fix that one thing and reload.
- **Sound:** the TV plays short sounds for unlocks, buzzes and answers. Browsers only allow sound after a click on the page, so click the TV screen once, or use the **Sound** button.
- **Settings:** these are at the top of `app.js`: `EARLY_POINTS` (the early-press penalty, 100), `EARLY_PENALTY_MS` (the ¼-second delay; set it to 0 to drop it), `BUZZ_SETTLE_MS`, and `REVEAL_MS` (how long the answer shows before the leaderboard).
