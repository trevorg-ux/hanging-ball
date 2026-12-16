HANGING BALL - NETLIFY SETUP

What's in this folder
  index.html                    the scoring page (unchanged apart from one line that loads the adapter)
  netlify-adapter.js            connects the page to the score server on Netlify
  netlify/functions/api.mjs     the score server (stores scores in Netlify Blobs)
  netlify.toml, package.json    tell Netlify how to run it

Optional photos: the page shows banner.jpg (top) and selborne.jpg (Course tab).
If you have them, put them in this folder before uploading. If not, the page simply hides them.

Deploy (no command line needed)
  1. github.com > New repository > name it hanging-ball > Create.
  2. On the new repo page click "uploading an existing file".
     Drag in EVERYTHING inside this folder (including the "netlify" folder) > Commit changes.
  3. app.netlify.com > Add new site > Import an existing project > GitHub > pick hanging-ball.
     Leave the build settings as they are > Deploy.
  4. You get a link like something.netlify.app.
     Optional: Site configuration > Change site name > e.g. hangingball-selborne.
  5. Open the link > Setup > Load official draw > Yes. Keep the page open until it says loaded.
  6. Enter one test score, check it shows on a second phone, then clear it.
  7. Send the link to the players.

Note: drag-and-drop deploys (Netlify Drop) won't work, because they don't run the score server.
