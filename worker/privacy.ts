/**
 * What the WhatsApp contact does with what it's sent, for anyone who asks: Meta wants an address
 * for it before it passes messages on (docs/10-WHATSAPP.md). It lives under /api/ because the
 * app's service worker keeps any other page that's opened as the app's own first page (sw.js).
 */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gila Hub · Privacy</title>
<style>
body { margin: 0; background: #fafaf8; color: #0a0a04; font: 17px/1.6 system-ui, sans-serif; }
main { max-width: 620px; margin: 0 auto; padding: 48px 24px 72px; }
h1 { font: 500 34px/1.2 Georgia, serif; margin: 0 0 24px; }
h2 { font-size: 17px; margin: 32px 0 4px; }
p, ul { margin: 0 0 12px; }
ul { padding-left: 20px; }
</style>
</head>
<body>
<main>
<h1>Privacy</h1>
<p>Gila Hub is a private to-do app for one household. It isn't a public service. Its WhatsApp contact adds what the people of that household write to it to their own lists.</p>

<h2>What it receives</h2>
<p>When you write to the contact, WhatsApp (Meta) passes on your message, when it was sent, and your phone number or WhatsApp id.</p>

<h2>What it's used for</h2>
<p>Only to add what you wrote to your household's lists, and to answer you. There are no ads and no analytics, and nothing is sold or shared.</p>

<h2>What is kept</h2>
<ul>
<li>Your message is read as it arrives, then kept only encrypted, with keys that are on your household's own devices. It waits like that until one of them adds it to your lists, and is then removed from the waiting messages. Your lists are end-to-end encrypted.</li>
<li>Your phone number is kept as a code made from it, not as a number, with its last four digits so you can recognise it.</li>
<li>Your first name, the names of the folders you chose to offer in WhatsApp, your time zone and how you write dates.</li>
<li>To recognise a message sent twice, and to know what a button you tap is about: the message's id, and the day and time it was understood to be for. These are cleared once they are more than eight days old, as new messages come in.</li>
</ul>
<p>Someone who isn't connected gets no answer. Nothing they write is kept, only the id of the message.</p>

<h2>Who else handles it</h2>
<p>WhatsApp messages go through Meta, under Meta's own terms. The app and its data are hosted on Cloudflare.</p>

<h2>Having it removed</h2>
<p>In Gila Hub, open Settings, WhatsApp, and tap Disconnect. The code for your phone, its last digits, your name, the folder names and the rest of those settings are deleted at once. What was already added to your lists stays there until you delete it. For anything else, ask the person in your household who set Gila Hub up.</p>
</main>
</body>
</html>`;

export const privacyPage = (headers: Record<string, string>) =>
  new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", ...headers } });
