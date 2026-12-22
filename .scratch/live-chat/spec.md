# Live support chat (v0.1.78)

Toolkit: Matt Pocock `/tdd`. Asked for by Amgad, 19 Dec 2026: every customer, inside the app; it shows on the Control Board, where BlackArk's support bot or a person replies; a chat can become a support case.

## How it goes

1. **App:** Help & support → "Chat with BlackArk". One open chat per person. The person sees, before the first message, what is sent: their words, the customer id, the app version and the language. Nothing else.
2. **App server** (`/api/support/chat`): sends with the install's BlackArk-signed proof, as a support case does. Before activation: customer `unverified`, tighter limits.
3. **blackark.uk** (`checkin/support/chat/`, PHP and Worker): checks the proof and the limits, adds the plan, and passes it to the board signed with `INTAKE_SECRET`. It keeps no message.
4. **Control Board:** `POST /intake/chat` keeps the chat. **Live chat** page: waiting chats first, read, reply, close, turn into a case. Roles: as cases.
5. **Support bot:** `/operator/chats`, with its own secret `OPERATOR_TOKEN`: list, read, reply. It cannot see customers, cases, payments or accounts, and cannot close or change anything else. Its replies are marked as automated. Note: the bot reads the customer's words, so the service it runs on handles them.
6. **Webhook:** on a new customer message the board tells `SUPPORT_WEBHOOK_URL` that something waits: event, id and time only (Amgad, 22 Dec 2026), signed with `SUPPORT_WEBHOOK_SECRET`. No words, no customer id. A webhook that fails loses nothing: the bot can also list what waits.

## Rules

- A message is taken once: the app gives it an id, and a repeat changes nothing.
- A chat belongs to one install, one customer id and one person of it. The person is an opaque id made by the app's server; nobody else in the company sees it.
- The app asks for news only while the chat is open on screen: every 5 seconds just after a message, slower when it is quiet.
- Limits: 4,000 characters a message; 20 messages in 10 minutes a chat; 5 new chats a day an install (2 before activation).
- Customer words are data. They are shown as text, never as HTML, and the operator answer says so to the bot.
- Audit: replies, closing and turning into a case are logged without the words.
- Deletion: a closed chat goes 1 week after it is closed, as the privacy notice says of support requests; an answered one that is quiet for 7 days is closed first. A chat turned into a case lives on in the case's notes.
- Where the paid step runs: none; the chat is free for every customer.
