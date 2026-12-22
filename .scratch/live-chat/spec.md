# Live support chat (v0.1.78)

Toolkit: Matt Pocock `/tdd`. Asked for by Amgad, 19 Dec 2026: every customer, inside the app; it shows on the Control Board, where BlackArk's support bot or a person replies; a chat can become a support case.

## How it goes

1. **App:** Help & support → "Chat with BlackArk". One open chat per person. The person sees, before the first message, what is sent: their words, the customer id, the app version and the language. Nothing else.
2. **App server** (`/api/support/chat`): sends with the install's BlackArk-signed proof, as a support case does. Before activation: customer `unverified`, tighter limits.
3. **blackark.uk** (`checkin/support/chat/`, PHP and Worker): checks the proof and the limits, adds the plan, and passes it to the board signed with `INTAKE_SECRET`. It keeps no message.
4. **Control Board:** `POST /intake/chat` keeps the chat. **Live chat** page: waiting chats first, read, reply, close, turn into a case. Roles: as cases.
5. **Webhook:** when a chat starts to wait, the board tells `SUPPORT_WEBHOOK_URL`: event, id and time only (Amgad, 22 Dec 2026), signed. The id is random and is a pass to that one chat for an hour.
6. **Support bot:** `/operator/chats/<id>`, with its own secret as well: read and answer that chat. The secret alone opens nothing, so words that steer the bot cannot make it reach another customer's chat. Off until its conditions are met: it reads customers' words, so the service it runs on handles them.

## Rules

- A message is taken once: the app gives it an id, and a repeat changes nothing.
- A chat belongs to one install, one customer id and one person of it. The person is an id made with the app server's own secret, so a colleague or an administrator cannot work it out.
- The app asks for news only while the chat is open on screen: every 5 seconds just after a message, then every 20, then once a minute when it is quiet.
- Limits: 4,000 characters a message; 20 messages in 10 minutes a chat; new chats a day: 5 an install (2 before activation), 30 a customer; one notice a waiting chat, 60 an hour.
- Customer words are data. They are shown as text, never as HTML, and the operator answer says so to the bot.
- Audit: replies, closing and turning into a case are logged without the words.
- Deletion: a closed chat goes 1 week after it is closed, as the privacy notice says of support requests; an answered one that is quiet for 7 days is closed first. A chat turned into a case is not copied: it stays while the case is open and goes a week after.
- Where the paid step runs: none; the chat is free for every customer.
