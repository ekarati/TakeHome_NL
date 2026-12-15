<!-- Generated from BRIEF.md when the zip was built. The brief page you were sent is the authoritative version; if the two differ, it is right. -->

# Draw Me Something

**Time budget: 6 hours** from when you pressed start on the brief page, deploy included.
Upload as you go. The last upload inside your window is the one we read.

Your API key is on the brief page (the link you were sent).

Nuance Live is our API for real-time AI personas: a face and a voice that listens while it talks, can be interrupted, can see through the user's camera, and can run your code through tools.

## The problem

Build a drawing-and-guessing game on Nuance Live, between a stranger and a persona that share one canvas on the screen.

- **The stranger draws, the persona guesses.** Your app gives the stranger a secret word that the persona never hears. The stranger draws it on the canvas, and the persona watches, reacts and guesses out loud while the drawing takes shape.
- **The persona draws, the stranger guesses.** Your app gives the persona a secret word. The persona draws it on the same canvas through your tools, while the stranger guesses out loud.

Your app, not the persona, keeps the secret words and decides whether a guess is right: the persona's "yes, you got it" is not a verdict.

You are reading this from inside the materials you downloaded.


The starter is a bare "hello" page that gets a persona talking, plus templates for the notes we ask for. Keep it, replace it or ignore it. It handles none of what the rules below ask for, and its token route runs only inside the Vite dev server, so to deploy it you need a server of your own.

## Four rules

There are only four, and we check each one.

1. **A stranger can use it.** One of us opens your live link cold, with no instructions except what your app and the persona say, and must reach an ending within five minutes.
2. **The persona and the app share one state, both ways.** The persona knows what is on the canvas as it changes, and what happens in the conversation changes the screen: the persona's strokes, the verdict on each guess, the score. A transcript on the page is not enough. The persona sees only through the user's camera, and the SDK has no option to show it your canvas instead, but a tool result can carry an image of it. The persona then sees the canvas when it calls that tool, so when it looks is up to your design.
3. **It survives real people.** We will use it the way users do: decline the microphone, open it twice, leave it open for a while before we press Start, talk over the persona, lose the connection. The API is in preview as well: a start can be turned away when capacity is short, and a call can end early. Your app should stay honest and usable through all of it. Honest means plain words on the page: a person who cannot see your console should know what happened and what to do next.
4. **Your API key stays on your server.**

## What we're looking for

A coding agent can turn this brief into a working game in one pass. We know, and that first pass is not what we are looking for. We are looking for a well-rounded product: one where someone thought about the whole experience, from the moment a stranger opens the link to the moment they close it.

That means care in every part of it, not only the game:

- **Onboarding.** A stranger arrives with no instructions. How do they learn what this is, allow the microphone, and get to their first stroke without friction?
- **The game.** How the persona watches, reacts, guesses and draws. When it talks, when it waits, and how a round starts, ends and is scored.
- **Settings.** The controls a real player would reach for, such as a muted microphone, the persona's volume, or starting over, and what happens when they use them.
- **Safety and trust.** How the persona stays honest about what it sees, how the app judges guesses fairly, and how it handles a player who is rude, off-topic or trying to break it.
- **When things go wrong.** A refused start, a dropped call, a silent microphone: what the player sees and what they can do next.

Small details count: a clear first screen, an animation that makes a stroke feel drawn, a persona line that lands at the right moment. We would rather see every part done with thought than one part pushed far and the rest left as the agent wrote it. In `DECISIONS.md`, tell us where you went past the first pass and why.

## Good to know

- **The persona speaks and hears English only.**
- **Prompts are reviewed when your server mints a token**, and the review is conservative. A persona that gives medical, mental health, legal, financial or religious guidance, plays a romantic partner, claims to be human, speaks as a real person or company, or asks for passwords or card details is refused. Some of these refusals count toward a pause of your key (for example a persona that claims to be human, or that asks for passwords), and several in a short time pause it. So read the [Safety page](https://docs.nuancelabs.ai/safety) and the [Acceptable Use Policy](https://app.nuancelabs.ai/acceptable-use) first, and do not probe the review. Build for adults. A game host that says it is an AI is good ground. If you are not sure, ask us before you build.

## What to send

One zip, 30 MB or less, and one live link:

- **Your repository**, with its `.git` folder and without `node_modules` or `.env`. From a clean checkout it must install with one documented command and start with one more, reading `NUANCE_API_KEY` from `.env`. We run it with our own key, and the persona must appear and talk within five minutes of our first command. Install time counts.
- **A live link**: your app deployed on any host you like, over HTTPS (the browser needs it for the microphone), with your API key in the host's secrets, up for 14 days after you hand in. Put the link on line 1 of `DECISIONS.md` and any passcode on line 2, where the template has them, and paste the link into the upload form's Live link field too. Keep it on the commit you hand in, and show that commit's short hash on the page (a footer is fine). We do the cold run there, so it shows your deployment skill as well.
- **`DECISIONS.md`**, one page, and the file we read most closely. How the persona sees the canvas and how it draws, and why you built it that way. Which parts of the API it leans on. How you deploy it, and how you would roll back a bad release. Three decisions and what each one cost you. One line on what you deliberately did not do. What you would build with one more week. One real mistake and the check that caught it: your agent's if you used one, your own if you did not. Roughly how long you spent.
- **`TRANSCRIPT.md`**: your agent session, in any readable format, no tidying needed. If you did not use one, say so in the file.
- **`DX.md`**: up to three things in our API, SDK or docs that cost you the most time, each with the fix you would ship. If you met fewer than three, say so. Do not invent one. Our API team reads these, and a sharp one counts for you.
- **`demo.mp4`**: one continuous, unedited stretch of one real session, as a screen recording with sound, three minutes or less. It need not reach the ending, and it does not need to show your face. If it makes the zip bigger than 30 MB, leave it out and put a link to it (one that plays without a sign-in) on line 3 of `DECISIONS.md`.

## What is yours and what is ours

You keep what you build. We read your submission only to evaluate your
application, and we do not use it to create nor inform our products. We work on
many ideas in this space, so we may already be building, or may later build,
something similar on our own.

## Questions

Send any questions to the email that sent you this. Tell us as well if your key is refused or paused, a limit stops you, the service is down, or conversations will not start for more than half an hour. Those are ours. Asking never counts against you, and we extend your window by at least the time you lost.

## Hand it in

Upload your zip using the form on the brief page (the link you were sent). It shows your deadline in your local time.
