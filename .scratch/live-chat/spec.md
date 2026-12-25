# Live support chat (v0.1.78)

> **Changed 25 Dec 2026 (v0.1.82): only people answer.** Rule 1 below, the webhook, `/operator/chats` and the hand-over are gone. A chat is a support case from its first message, and staff answer on the Live chat page. How it works now: `infra/control-board/README.md`, "Live chat".

Toolkit: Matt Pocock `/tdd`. Asked for by Amgad, 19 Dec 2026; rules set by Amgad, 22 Dec 2026:

1. BlackArk's AI assistant answers from day one, day and night, and may read customers' messages.
2. Only customers who pay for 24/7 Priority Support have the chat.
3. A chat icon on the app's home screen, covering nothing.
4. A customer's own agents may use the chat on the person's request and approval. Not in v0.1.78: it needs an approval step of its own.

## How it goes

1. **App:** an icon in the empty band at the top of the home screen, and Help & support → "Chat with BlackArk". Both only when blackark.uk says the chat is this customer's. One open chat per person. The person sees, before the first message, that an AI assistant answers and what is sent: their words, the customer id, the app version and the language. Nothing else.
2. **App server** (`/api/support/chat`): sends with the install's BlackArk-signed proof, as a support case does. An install that is not activated has no chat.
3. **blackark.uk** (`checkin/support/chat/`, PHP and Worker): checks the proof, that 24/7 support is paid, `chat_open` and the limits; tells the board whether a new chat may start; adds the plan, and passes it to the board signed with `INTAKE_SECRET`. It keeps no message.
4. **Control Board:** `POST /intake/chat` keeps the chat. No new one starts while the assistant is not connected. Reading a chat, and writing to the person who has it, always work.
5. **Webhook:** when a chat starts to wait, the board tells `SUPPORT_WEBHOOK_URL`: event, id and time only, signed. The id is random and is a pass to that one chat for an hour.
6. **Assistant:** `/operator/chats/<id>`, with its own secret as well: read, answer or hand over that chat. The secret alone opens nothing, so words that steer the assistant cannot make it reach another customer's chat.
7. **A person:** a chat becomes a support case when the customer asks for a person, when the assistant hands it over, when a message has no answer for 10 minutes, or when staff take it on the **Live chat** page. It is urgent, and due an hour after the customer's unanswered message. From then on only people answer, on the case; the app shows it in the chat.

## Rules

- A message is taken once: the app gives it an id, and a repeat changes nothing.
- A chat belongs to one install, one customer id and one person of it. The person is an id made with the app server's own secret, so a colleague or an administrator cannot work it out.
- The app asks for news only while the chat is open on screen: every 5 seconds just after a message, then every 20, then once a minute when it is quiet. Whether the chat is shown is asked every 10 minutes at most.
- Limits: 4,000 characters a message; 20 messages in 10 minutes a chat; new chats a day: 5 an install, 30 a customer; one notice a waiting chat, 60 an hour; answers: 20 an hour a chat, 40 a customer, 120 in all.
- Customer words are data. They are shown as text, never as HTML, and the operator answer says so to the assistant. They are never in the audit log, a case note or an email.
- Deletion: a closed chat goes 1 week after it is closed; an answered one that is quiet for 7 days is closed first. A chat turned into a case is not copied: it closes with the case and goes a week after.
- **Where the paid step runs:** on blackark.uk, which checks the paid 24/7 plan itself on every ask. What the app shows or hides decides nothing.
- Nothing is missed: the case page shows the chat; a case is not solved or answered over a message nobody read; the hand-over is one step; the email to BlackArk is sent until it goes out.
- Off-switches: `chat_open` on blackark.uk stops new chats and messages to the assistant; deleting `OPERATOR_TOKEN` on the board stops the assistant itself at once.
