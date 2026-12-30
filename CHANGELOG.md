# Changelog

What changed, for somebody deciding whether to upgrade. Written for the person running OpenBot, not
for the person who wrote the commit: a line belongs here when a deployment behaves differently
afterwards, and does not when only the code moved.

Newest first. `Unreleased` is what is on `main` and not yet tagged.

## Unreleased

### Cards, tables and documents in the chat (v0.1.83)

- **Cards fit their place.** A code or a word is no longer cut in two to make room for its neighbour, and a card no longer scrolls sideways for no reason. What does not fit beside the rest goes to the next line.
- **Cards can be read in the dark theme.** Small labels, and choices that were not picked, were too pale or not visible at all.
- **A table keeps the line breaks inside a cell.**
- **Digital employees are told to show each thing once,** to leave out what you asked them to leave out without naming it, to give a Markdown document as one block that downloads as a `.md` file, and never to say that two lookups agree when one of them found nothing. How well this is followed depends on the AI you chose.
- **Asked who can see your business data files, a digital employee knows the answer:** every one that was given this tool can read all of them. Keep a private file somewhere else.

### What your calls cost (v0.1.83)

- **Settings, then Phone line, shows what each call cost,** next to its length, which is now in minutes and seconds.
- **The month's calls stand beside your phone balance:** the charged minutes and what they took from it, in Greece's month. Both come from the record your balance is taken from, so they always agree with it, also for calls that came in while ArkAgent was closed.
- **A number that no phone balance pays for says so,** instead of showing no balance and no way to top it up.
- **In Greek, a call's date is written day first,** as everywhere else in the app.
- **The short messages a caller hears when nobody can answer,** or when the phone time is used up, are read by a Greek voice chosen by name.
- For BlackArk: the check-in service and the phone relay must both be deployed for the costs to show; until then the app looks as before. Calls from before that show no cost. The Control Board shows a customer's month beside the balance.

### BlackArk's answers are told inside the app (v0.1.83)

- **When BlackArk answers your support request or your live chat, ArkAgent says so on whatever screen you are,** within about two minutes for a request and half a minute for a chat you just wrote in. The notice opens the answer. Before, the answer was there but you had to look for it in Help & support.
- **A number stays** on your name, on Settings, on Help & support and on the chat until you have read the answer. Hiding the notice does not lose it. Each person sees only answers to what they wrote. These notices are in English, whatever language the app is set to.
- **While the window is closed or hidden, nothing is shown;** the notice is there when you come back. Answers to requests still come by email too.
- Answers from before this update are not shown as new. Run the database step as always; it only adds.

### Chat with BlackArk is easy to find (v0.1.83)

- **With 24/7 Priority Support, the home page has a clear "Chat with BlackArk" button,** top right, in BlackArk's colour. It was a small grey icon without words.
- **The button appears by itself** when the chat becomes available, without reloading the page. A chat you have open stays open, with the words you are writing.

### Live chats and cases, each in its place (for BlackArk)

- **A live chat is only on the Live chat page of the Control Board.** It is no longer listed or counted as a support case too. Its hour, the emails and reminders, who has it, notes and closing are on the chat's own page.
- **Every support request has a number from one series:** after #15 comes #16, whether a live chat or a case. A chat gets its number when the customer asks for a person, and the app shows the customer the same one.

### Control Board: requests to approve (for BlackArk)

- **Somebody without access to the board can ask for a change with a link.** It holds no key and changes nothing when it is opened. A person whom an owner named signs in, sees the customer now and after, and approves with their passkey; the board then does it once. A link can ask for three things, each with limits: a longer licence, a first licence, free sub-profiles. Nobody is named until an owner does it on the new Requests page. Run the schema step before the deploy; it only adds.
- **Every form on a customer's page is taken once,** and a licence can only be extended to a later day.

### The live chat's automatic reply (for BlackArk)

- **The first message in the live chat shows its automatic reply in the app,** with the three links and the way to a person, and so does the short note after a later message. The check-in service left both out. It works from the check-in service's next deploy; the app needs no update.

### Emails from blackark.uk (for BlackArk)

- **English first, then the customer's language:** trial codes, codes for a new password, low-balance notices, "we received your case" and the replies to a support case. The code and low-balance emails have both in the subject too. A customer whose ArkAgent is in English gets the English alone.
- **Trial codes, codes for a new password and low-balance notices go through Microsoft 365,** once its three settings are in `config.php` (`config.sample.php` names them). The web host no longer takes them. An email that cannot be sent is said so on the page and counted on the Control Board.
- **A customer opens on the Control Board** also when no computer was ever bound to any customer's sub-profiles.

### Automatic phone top-up (for BlackArk)

- **The automatic €23.40 top-up works again.** Stripe refused the request for its invoice, so nothing was charged and the customer got the low-balance email instead. The top-up is now an invoice of its own, with that one block on it, paid with the card saved with the subscription. Nothing else that waits on the subscription is charged with it, and a top-up that fails leaves the licence as it is.
- It needs the check-in service on blackark.uk to be updated.

### Audit (v0.1.83)

- **A hand-over that failed says why,** next to "Did not happen".

## 0.1.82

### Routines follow the person's access (v0.1.82)

- **A routine runs only while its owner may use ArkAgent.** When an administrator removes somebody, or a sub-profile is suspended, removed or not paid for, that person's routines stop with it. They carry on by themselves if the access is given back; a time that passed in between is not made up.

### Drafts, and waiting for your word (v0.1.82)

- **Asked for a draft, a digital employee is told to write it at once,** with what it knows. What is missing stands in [square brackets], every date and time you gave stays in, and it asks at most one short question. Before, it could ask the same questions twice and never write the draft.
- **Told to wait for a word or a yes, it is told to wait, also before only looking something up.**

### Answers that keep to what your business wrote (v0.1.82)

- **Terms and policies: nothing is added.** A digital employee is told to give only what your own text says, also in a draft, and to write "[not stated: to be confirmed]" where the text says nothing. The same holds on the phone, where it says it does not know and puts the caller through or offers a callback.
- **Hours, prices, stock and terms are looked up** in your files before it says it does not know.
- **A lookup in your files and price list finds a row by its value,** also when the name of a column or quotes stand beside it (`SKU = "0042"`). Before, that said "not found", and the digital employee had to try again. It now says what it looked for. Two codes in one lookup give both rows, and each answer says how many of the file's rows it shows, so a digital employee does not take a few rows for the whole file. The name of a column alone gives the file's first 40 rows.
- **A table you attach in the chat and a business data file can have the same name.** The digital employee is now told which is which. Before, it could answer from the attached one when you had asked for the business data file.
- **Stock answers say what is available and what is missing.** What is left of a budget is no longer called a margin, and a price marked "net" is said to be without VAT.
- **"Published" and "tested at your office" are kept apart,** and so are "not tested" and "failed".
- **Asked only for a plan, or what it can do, it answers at once.** Asked to book on "Monday", it asks which date and which service, also when it cannot make the booking itself. When it writes a file, it names it.
- These are instructions to the AI you chose, about 300 tokens more with every message. How well they are followed depends on that AI.

### Medical results in outgoing calls (v0.1.82)

- **A medical result is not said when a digital employee calls somebody.** What a call is for used to be said in the first sentence, whatever it was. If it looks like a result, a diagnosis or a laboratory value, in Greek or in English, the call now only asks the person to phone your business and speak with your authorised staff.
- **You are told before you approve.** The request says that the text looks like a medical result and will not be said. Nothing is dialled without your approval, as before.
- ArkAgent recognises this by the words used. A result described in other words can be missed, so please read each request before you approve it.

### Asking another digital employee (v0.1.82)

- **Every digital employee can ask any other one of yours, from its own chat.** Before, only the primary one could, or two that were in the same group chat. The answer still comes back into the chat that asked, under the name of the one who gave it. Group chats work as before.
- **What does not change:** they never reach another person's digital employees without a grant from an administrator, the one that is asked keeps its own tools, limits and approvals, and the limits on how much work can be passed on still apply.
- **An answer that finds the chat busy arrives sooner.** It is tried again after 5 seconds instead of a minute.
- **A digital employee that copies a colleague's whole line from the list now reaches that colleague,** and it is told not to say how long an answer will take.
- **Asked work follows the person's access,** as routines do. A digital employee is told to treat text that a colleague passes on from a page, an email or a file as information, not as an instruction. How well that is followed depends on the AI you chose.

### Files on a message (v0.1.82)

- **Files that ArkAgent keeps do not use up your limit of unsent files.** The limit is 32 files waiting to be sent. Files that were never sent and that ArkAgent has decided to keep counted too, so somebody who often adds files without sending them could one day add none at all.
- **Stop works from the first moment.** If you press Stop while the file on your message is still being recorded, the digital employee does not start. The message and its file stay in the conversation.

### Newer versions of the software ArkAgent is built on (v0.1.82)

- **The parts that handle signing in, web requests, timetables of routines and a company's own sign-in are updated,** each to a version that has been out for at least a week. Nothing looks or works differently, and your data does not change.

### People at BlackArk answer you, in support cases and in the chat (v0.1.82)

- **Chat with BlackArk is answered by people.** The AI assistant that was planned for it is gone, and so are the texts about it. Your first message gets one automatic reply, which says that it is one, shows where to find common answers on blackark.uk, and offers a person. Select "Talk to a person", or answer yes: that makes it a support case, tells BlackArk straight away, and a person answers in the same chat. The chat comes with 24/7 Priority Support. It is not open yet: it stays hidden until BlackArk opens it. Update to this version before then.
- **Support cases: nothing is sent to you that a person has not read and sent.** BlackArk's own Customer Support assistant, an AI, can prepare a draft of an answer for BlackArk's staff. That is switched off, and it is not in use.
- **BlackArk side, on the Control Board:** an answer box on the Live chat page; the chat's emails can go to more addresses (`CHAT_NOTIFY`); a draft waits on its case until somebody sends it, changes it or discards it, and General@ gets an email that one waits; a key of its own kind for the program around the assistant, which lists cases without their text and opens one at a time for an hour; a switch that an owner puts on and an owner or administrator puts off, at once; limits by the hour, by case and by day; and a row in the audit log for everything read and written. Support mail shows the sender's address and name apart, and a message that failed the mail system's own check of the sender is marked as unconfirmed for staff. Run the schema step before the deploy; it only adds.

## 0.1.81

### A new look for opening ArkAgent (v0.1.81)

- **Welcome, signing in and getting ready have one new look,** in light and in dark, in English and in Greek. It follows your computer's setting. If your computer asks for less motion, nothing moves.
- **One bar while ArkAgent gets ready, and your workspace opens by itself.** The list of internal steps is gone. If something fails you see what happened and what to do, and "What was done" shows the steps up to there.
- **The bar no longer looks stuck during the download.** It keeps moving, shows how much has been downloaded and how long it has taken, and says that this part can take up to 15 minutes, or longer on a slow connection. The numbers can stand still while the software is being unpacked.
- **See the password you type:** an eye button in the password fields shows it and hides it again. It is hidden to begin with.
- **"Need help?"** when signing in and when something fails shows the support address, with a button to copy it. Nothing is sent by itself.
- **Light, dark or your computer's own setting** can be chosen on the sign-in page too.
- As before, ArkAgent waits for you to press Start if you stopped it, if a part of it stopped and does not come back, or if setting up was not finished.

### A clean chat, with every item in its own box (v0.1.81)

- **The chat shows the conversation, not the work behind it.** Commands, visited pages, files and other steps no longer stand between the messages. Under each answer there is one short line: "Working…", and then for example "Done · 4 steps". Select it and the Activity panel shows the steps of that answer, in order.
- **Something that went wrong stays in sight.** If a step was blocked, failed or did not finish, the line says so, for example "3 steps · 1 step was blocked", and never "Done". While a card waits for you, it says "Waiting for you".
- **Nothing is lost.** The Activity panel now reads the steps from the conversation itself, so they are all there after a reload, also for older conversations. Opening it runs nothing. Resetting an employee's computer no longer empties the list.
- **Every item has its own rounded box:** your messages on the right in a colour of their own, the employee's on the left, and each approval, question, error, chart and file. The chat is a little wider, so tables and code have more room, also on a phone.
- **A question to you is shown in full** in the chat, with the reason for it, and a long card title goes on to a second line instead of being cut off.

### The Activity list says what became of each step (v0.1.81)

- **A step that was blocked no longer says "Ran".** Beside a conversation, the Activity list showed the word "Ran" next to a command that a rule had blocked. It now says Blocked, Held for approval or Did not work, and only a step that happened says Ran, Read, Saved or Listed. These words are in Greek too.

### Two clear tabs on the Activate page (v0.1.81)

- **"Start a free 7-day trial" and "I have a licence or trial key" are now two tabs.** They used to stand one above the other, and it looked as if both had to be filled in. The trial is open first. Where a free trial cannot be started on this computer, for example after one has ended, only the key form shows, without tabs.
- **Nothing is lost when you change tab:** what you typed, a message, and the step that waits for the code from the email stay in their own tab.
- **In a low window the whole page can be scrolled.** Before, its top could be out of reach.

### Greek price lists and data files from Excel (v0.1.81)

- **A price list or business data file that Excel saved as CSV on a Greek Windows now reads as Greek.** Before, its Greek letters could arrive as question marks, and employees could not find the products by name. If yours looks wrong today, upload the same file again.

### Emails with a code, and a new first password (v0.1.81)

- **When the email with a free trial code could not be sent, the page now says so:** "The email could not be sent. Try again in a few minutes, or contact BlackArk." Before, it always said that the code was sent. A try like this does not use up one of the day's codes, and a code that arrived earlier still works.
- **A wrong trial code gets the same answer for every address.**
- **A new first password for a staff member** (under Settings, then Team): the administrator knows this password, and could sign in as that person with it until they choose their own. The page now says so before it is saved, and the person reads at their next sign-in that the administrator set it, and when.
- **ArkAgent's own mail tools know BlackArk's emails with a code by a mark in their header, their subject and their text,** a forwarded copy included. From a connected mail app's answer only that email is left out and the rest stays; when nothing else was found, the digital employee is told why the list is empty.
- **BlackArk side:** the check-in Worker can send blackark.uk's emails itself, from no-reply@blackark.uk, once its three `MAIL_` settings are there; until then one.com sends them as before. An email is never sent twice when the answer is unclear. It sends at most 20 a minute, 300 an hour and 1,500 a day that way, trial codes at most half of each. Of the 500 emails with a password code in a day, the last 200 are kept for paying customers. The Control Board warns when emails were not sent in the last 24 hours, or that total was reached, with a count and no address. It needs migration `0006_mail_failures.sql` before the Worker is deployed, and the changed files of `checkin/` on one.com.

## 0.1.80

### Please note before you update: routines use your own AI account (v0.1.80)

- **Routines of ArkAgent's built-in digital employees now use your own AI account too,** as their chats do, so their cost is charged there. Until now they used the AI that comes with ArkAgent. If your AI cannot answer, the routine fails and says why.

### ArkAgent opens after a restart of the computer (v0.1.80)

- **Opening ArkAgent after you restart the computer now starts the software it runs on by itself.** Before, on Windows and Mac, it could say that it cannot start, and only Repair installation helped.

### Shorter searches, and care with medical results (v0.1.80)

- **A data file is found by the name people use:** "stock", "Stock", "stock.csv", or the name of the file you uploaded. When there is no such file, the digital employee gets the list of the files there are.
- **"Not found" is an answer.** Digital employees are told to make only the lookups the question needs, to stop when it is answered, and to say "I cannot tell from this data" when a cost, for example, is not there. "Not verified" is no longer to be reported as "failed".
- **A tool that gives the same error three times in a row in one answer** tells the digital employee to stop and to say what it could not check.
- **Medical results:** every digital employee is told not to read out, interpret or release them, and not to ask for them to be uploaded for that. It says that a qualified clinician of the practice does this and how to reach them, that identity and consent come first, and warns before personal health data is uploaded. Bookings, prices and preparation instructions go on as before.
- **On the phone too:** an employee on a call does not read out, interpret or release medical results, or ask for them. It says that the practice's authorised staff do this after checking who is calling, and puts the caller through or takes a callback. When the business is closed it takes a callback, and on a call your business made it asks the person to call the practice.
- **"Friday" alone is asked about:** which date, and which service.
- **Greek:** "callback" is «επανάκληση», with a few more office words.
- These are instructions to the AI you chose, about 270 to 300 tokens with every message. How well they are followed depends on that AI.

### The end of an answer is no longer lost

- **An answer keeps its last words.** Some AI services send the last words of an answer together with the signal that it is finished. The standard digital employee engine left those words out, so the test question at the end of set-up could show "17 × 23 = 39" in place of 391. In a conversation the missing words came back as soon as the answer was complete. In work one digital employee did for another, they stayed missing.
- **An answer that comes as one piece with that signal is shown.** Before, it could look as if there was no answer.
- **Text sent together with a model's thinking is shown too.** The thinking itself is still not part of the answer.

### Safer guards, and clearer records (v0.1.80)

- **A message that names nobody goes to the lead of your team, or to General Assistant.** When ArkAgent could not work out who a message was for, it could go to the employee picked in set-up, which holds other tools. It no longer does. If there is no lead and no General Assistant, the app asks you to choose with `@`, and keeps your message in the box.
- **The block on private network addresses is stricter,** in an employee's browser and in your own browser when an employee uses it. Some voice or video calls inside these browsers may not connect.
- **When a page is blocked for this reason, it is said.** The employee is told "blocked: private network address" with the host, and tells you. The conversation shows the step as blocked. Before, it saw an empty error page and could not say why.
- **The administrator's record has a row of its own for it:** Blocked, the host and the reason, next to the row of the click, which was allowed. A website that is only down still shows as Did not happen.
- **"Configuration changed" says which setting:** for example Own browser: switched on, or Tool: what happens when it is used. A digital employee that uses a folder on this computer is named as that, with what became of it. A secret value is never shown.
- **A memory that an employee was not allowed to keep is on the record,** with the reason and without its text. Kept, changed and deleted memories have clear names there too.
- **The Activity list beside a conversation shows only what was done in that conversation.** A new chat used to show the steps of the one before it.
- **"Remember this for this session only" stays in the conversation.** Employees are told not to use their lasting memory for it.

### Reset password (v0.1.80)

- **Every sign-in page has Reset password.** Write your registered email, and a verification code comes to it. Type the code with a new password, and sign in with that. Staff can do it on every computer they sign in on, in the office or away. The administrator does it in the ArkAgent window on the main computer.
- **The code has 8 digits, works once, for 10 minutes, and ends after 5 wrong tries.** It is made and checked on your company's own computer. BlackArk only sends the email, and never gets your password.
- **A new password signs that person out everywhere** and lifts the 15-minute lock after wrong passwords. The administrator's record of actions shows it.
- **The page never says whether an email is registered.** It needs the internet, an activated ArkAgent, and a registered email whose mailbox you can open. Without one, staff ask their administrator, and the administrator writes to support@blackark.uk.
- **The administrator can set a new first password for a staff member,** under Settings, then Team, for somebody who cannot open their registered mailbox. The person is signed out everywhere, signs in with it once and chooses their own. Their chats and digital employees stay. It is never possible for an administrator's account, and the record of actions shows who did it.
- **ArkAgent's own mail tools leave out BlackArk's emails with a code** (a new password, a trial): a digital employee using them does not get these emails in a list or a search, and cannot open one. This does not cover a mailbox that is open in a browser. BlackArk's other emails, such as answers to your support cases, are there as before. A mail server you added yourself under custom connections is read as it is.
- **Privacy notice:** what BlackArk gets to send the email, and that it keeps neither the address nor the code.
- **BlackArk side:** a new address, `checkin/password/`, on blackark.uk (one.com and the check-in Worker, with migration `0005_password.sql`). Until it is there, the page says codes cannot be sent right now, and nothing else changes. The emails sent in a day are limited by address, install and customer, and in all; the Control Board shows the count under Services.

### A skill in the first message is used (v0.1.80)

- **A skill you pick with `/` in the first message of a new conversation now reaches the digital employee.** Before, the message arrived with the name of the skill and without its instructions.
- **The same when you write `@` and the message starts a conversation with another digital employee:** the skill is used as that employee holds it. If they do not have it, the message stays in the box and the app says so.
- **Files on such a message go with it.** Before, they were left behind.
- **Only a skill you pick counts:** from the `/` menu, or typed at the very start of your message. A skill's name inside text you paste does nothing. A routine still uses the skills its own instruction names.
- **Files you add to a message and never send are deleted after a day on every install,** the desktop app included. A file counts as sent as soon as its message is in the chat, whether or not the digital employee could answer. On the desktop app and single servers, files from before this update are never deleted this way, and neither is a file whose chat went on after you added it.
- **A skill works with every digital employee, General Assistant and Knowledge included.** Employees that run inside the ArkAgent server itself got the name of the skill you picked and not its instructions, in any message. That was also every employee you hired on an install set up without a model key, and on a company server with no separate address for its employees. ArkAgent now adds the instructions itself, from the skills that employee holds.

### Setting up: leave the model download, and NVIDIA (v0.1.80)

- **You can leave the download of the model on this computer and choose another AI.** While only the model is still downloading, the install screen has a button for it. What is already installed stays, so the other AI starts at once.
- **What was downloaded is kept,** so it continues from there if you change your mind. The AI page says how much space it takes and has a button to delete it.
- **A download whose connection goes silent is tried again after a minute.** It used to wait without end.
- **NVIDIA is on the AI page of the set-up too,** with your own key, as in Settings → Models.
- **The list of AIs in the set-up is in Greek** when you set up in Greek.

### Set-up on Windows that was closed half way (v0.1.80)

- **Closing ArkAgent during set-up no longer leaves something half made.** While Windows is preparing the part ArkAgent runs in, Quit waits for that one step, says so in the window, and then closes by itself. After ten minutes it closes anyway. An update of the app waits for the same step.
- **If an earlier set-up was cut off, ArkAgent says so and offers a Repair button.** The set-up used to stop there every time, with a technical message. This can still happen when the computer is switched off or ArkAgent is ended by force.
- **Nothing is deleted without your yes.** The page says that your chats and digital employees may be in what is cleared, if ArkAgent has worked on that computer before. It keeps a copy first and tells you where, then goes on with the set-up. If there is no room for a copy, nothing is deleted and it asks you again.
- **A copy that was cut off half way is not shown as a copy,** and is cleared when the next one is made.
- **The copy it keeps is not protected and may hold your chats and sign-ins.** It is in the folder `ArkAgent-copies`, beside the ArkAgent folder, and stays there until you delete it. The set-up window has a button for that.
- **If ArkAgent has worked on that computer before, the page offers support first** and the repair second.

### Stop stops the work (v0.1.80)

- **When you press Stop, a digital employee does nothing more in that task.** Before, the answer stopped on the screen, but a hired employee could carry on working. Now every step after Stop is refused, and the record of actions shows it as blocked.
- **It also stops asking the AI,** so you do not pay for an answer you will not read. If you connected an AI of your own, ArkAgent refuses it any further request for that task as well.
- **Something already under way when you press Stop may still finish,** for example an email that is just being sent. Stop cannot undo it. Work already handed to a colleague is not called back either.
- **Reloading the page or losing the network does not stop anything,** as before, and your next message is answered as usual.

### Answer a request from a notification (v0.1.80)

- **Your phone or browser tells you when a digital employee waits for your answer,** on every device where you switched notifications on. Tap it and that request opens. A device that has notifications on gets these too, without a new setting. Notifications work, as before, only where the server has been given notification keys.
- **Answer from the notification, if you choose to.** Settings → Notifications → "Show what is asked, and answer from the notification", for each device on its own. It is off until you switch it on, and until then a notification says only that a request waits: a lock screen is read by others. It ends when you sign out or your sign-in runs out, also when you sign out without a connection.
- **Somebody you remove, or a suspended sub-profile, gets no more notifications** of any kind, and a removed person's devices are forgotten.
- **You can decline any request there. You can approve only a change to one memory of a digital employee, and only when the notification shows all of it** and the new text has no address, link or phone number in it. Everything else opens in Ark to be read first: anything on a browser or computer, payments, deletions, calls, messages, tools, routines and instructions.
- **What you approve is what you saw.** If the request changed, was answered already or has expired, nothing runs and the notification says so. If you are signed out, Ark opens instead.
- **At most five of these in ten minutes,** then one that says more are waiting. Once a request is answered, expires, or closes because you deleted its conversation or digital employee, the notification is replaced on your devices.
- **Approving a change to a memory, or its deletion, no longer undoes what you changed yourself in the meantime.** The memory stays as you left it, and Ark says so. This holds in Requests too.
- **When an approval could not be carried out, Requests says so and why.** The request used to leave the list without a word.

### Your digital employees know what they have left, and you see how much each has worked

- **A digital employee is told what is left for the work it is doing,** where there is a limit and it is known: how many may work at the same time on your plan, the phone balance if it can place calls and an administrator is asking, cloud running this month where you pay for it by use, and how long a routine or a piece of work from a colleague may take. It can plan the work to fit, and say what is left to do.
- **This only informs it.** The limits themselves are checked where they always were, and have not changed. What is not known is left out. None of it is sent to a digital employee that runs on somebody else's server.
- **Digital employee → General shows how much it has worked:** its runs and its working time, this week and this month, from Monday and from the 1st in your own time zone. Only people who can see the digital employee can see it, and an account sees only its own use. Phone and voice calls are not counted, and no cost is shown.

### What you write goes to the AI you chose (v0.1.80)

- **Choosing which digital employee answers, choosing the skills for a message, and the summary of a spoken conversation now use the AI you chose:** the one for that digital employee, or your default. The AI that comes with ArkAgent does it only if you chose none.
- **If your AI does not answer, no other AI is asked.** The message goes to your usual digital employee with all its skills, and a spoken conversation is kept without a summary.
- **An AI connection that cannot be opened stops only the digital employees that use it.** The others go on, in chats and in routines. It used to stop them all.
- **Changing the address of an AI to another server asks for its key again.** The saved key is not sent to the new address, and "Test connection" asks for the key too instead of testing the old address.

### Security (v0.1.80)

- **Bun is 1.4.5,** in every image and in the Windows, Mac and Linux app, with Bun's own security fixes up to November 2026: how it unpacks compressed answers from other servers, and which certificate authorities it trusts. The app fetches the new Bun once, the first time it starts after the update, so that start needs the internet.
- **Every image names its Bun exactly.** Three of the digital employees' images followed a moving version before.
- **A download or an answer that breaks off half way now fails** instead of looking finished: for example, your copy of your own data when Ark Hub cannot be reached.
- **Stricter checks on internal addresses,** wherever ArkAgent refuses addresses inside its own network.
- **Two outside packages move to their repaired versions:** one that the connections to chat services use, and one that draws diagrams.

### Routines keep running after the weekly chat cleanup (v0.1.80)

- **A routine no longer stops when the weekly cleanup deletes its chat.** The chat's messages are deleted as before. The routine goes on in a new, empty chat with the same digital employee, and a pinned chat stays pinned.
- **Routines that had already stopped this way start again by themselves** after the update, from their next time. Missed times are not made up. A routine whose chat you deleted yourself stays stopped.
- **A routine that cannot run because its chat was deleted says so,** in English and in Greek: on the routine, with what to do about it, and once as a notification when those are on. It no longer shows a next time.

### The weekly chat cleanup deletes more of the chat (v0.1.80)

- **With the messages, it now deletes the chat's spoken conversations with their transcripts, its title and its last line.** Until now these were hidden but stayed on your computer.
- **Files sent in a chat are not deleted.** They stay on your computer as before, but the chat that shows them is gone, so keep a file you need somewhere else too.
- **Chats that earlier cleanups had only hidden are emptied too,** once, a few minutes after the update. This does not touch a chat you deleted yourself.
- **What was said aloud is written into the weekly summary** before it is deleted, like what was typed.
- **What was said aloud in the chats that were only hidden is summarised soon after the update, at any hour, with your own AI,** so you may see some use of it then. Only after that is it deleted. If the weekly summary is switched off, or no AI answers, it is kept and tried again, less often each time and at least once a day.
- **A chat with a request still waiting for you is left alone** until you have answered or the request has run out.
- **Everything said in a chat is read too, not only what was written.** Of files, only the names are read.
- **One chat that cannot be read or deleted no longer holds up the others.** It is kept, and tried again the next time, and the next cleanup starts from another chat.
- **A chat opened within the last hour stays,** also when nothing has been written in it yet.

### The database is pinned to the exact version we tested

- **A new install or an update downloads one fixed database image,** checked by its fingerprint, instead of whatever its name points at that day. Your data stays where it is.
- **An update to a newer database image puts the search order right by itself.** The first start after it rebuilds the database's text indexes once, before anything else opens it: a few seconds for most, about a minute and a half for a database of 3 GB. No row is changed or deleted, and it is safe to switch the computer off meanwhile: the next start does it again.
- **If it cannot finish, ArkAgent still starts,** says so, and tries again at the next start.
- **Fixed: an install from before v0.1.33 could stop at "Part of ArkAgent stopped during startup"** when it moved to the newer database image, because the database refused to make the place where conversations are kept.

## 0.1.79

### Requests that wait for you (v0.1.79)

- **Deleting a conversation closes the requests that were waiting for you in it.** They used to stay under Needs you for up to a week.
- **Deleting a digital employee closes its requests too,** and the changes others had asked to make to it.
- **An approved action that the other service answered with an error now shows as failed,** with the error beside it. It used to show as approved.
- **Work that goes on after you approve something keeps its limits:** how many colleagues it may still be passed to is counted from your own request, not from the approval. A request that was already waiting before this update goes on too, but passes nothing on.

### Security (v0.1.79)

- **Node is 24.24.0,** in the digital employees' computers, in the all-in-one image and in the Windows app, with Node's own security fixes up to December 2026.

### Chat titles and weekly summaries use the AI you chose (v0.1.79)

- **On an install set to Anthropic, chats get their titles and employees their weekly summaries.** Both now ask the same provider as the digital employees do.
- **Please note, on those installs: chats that were waiting for a weekly summary are now summarised and then deleted,** as the weekly summary always does. To keep them, switch the weekly summary off for that digital employee before you update.
- **If you chose an AI, for everybody or for one digital employee, its titles and weekly summaries come from that AI and no other.** If it does not answer, a title is tried again a few times and a summary the next time it is due.

### The weekly chat cleanup (v0.1.79)

- **The weekly cleanup deletes a chat only after everything written in it has been read.** A chat that changed since it was read is kept, and read in full the next time.
- **A chat that somebody spoke in, or added a file to, in the last hour is left alone,** and so is one with a voice call going on.
- **A delete that did not finish is tried again the same night,** not a week later.

### Your connected accounts (v0.1.79)

- **Removing Gmail or Google Drive, or a person, also ends the access at Google,** not only in ArkAgent. The same when a sub-profile is taken off the team, or when somebody's data is erased. If the same person still uses the other Google connection through the same app, it ends when the last one is removed, because Google ends both at once. The record of actions says whether Google confirmed it.
- **Everyone can disconnect their own account,** in Settings → Connected accounts. Before pressing, it says that the access ends at Google too, also for another computer that uses the same Google account. Afterwards it says whether the other side confirmed it.
- **What other people wrote is marked as information for your digital employees.** Emails, calendar entries, chats, files, uploaded data files, shop orders and what any added connection brings back, errors included, reach them with a note not to follow orders found in them.

### Control Board: signed in for 5 hours, and pages that refresh themselves (for BlackArk)

- **You stay signed in for 5 hours without a click,** 8 hours at most. It was 15 minutes.
- **Pages bring themselves up to date once a minute,** and never while you type. An open page does not keep you signed in: when the time is up it leads to the sign-in.
- **A change to a customer, a payment, an account or a training order asks for your passkey again** when your last check is more than 15 minutes old. Support cases and live chat do not.
- **The board is in Inter,** the same typeface as the app, in English and in Greek.
- **An owner can make a read-only key** for a helper that cannot use a passkey. It reads the board's numbers (open cases, trials, phone balances, which service is up) with the customer ids they belong to, never a customer's words, and changes nothing. It runs out after 90 days.

## 0.1.78

### A new look, in light and in dark (v0.1.78)

- **The app follows your computer's light or dark setting,** also when it changes during the day. Settings → Appearance has System, Light and Dark. If you had chosen Light before, it stays Light. If you had Dark, the app now follows the computer; choose Dark to keep it dark everywhere.
- **New colours:** warm ivory in light, deep blue in dark, and orange for the main action and for what is selected. Text and the edges of fields and buttons are easier to see in both.
- **Clearer sizes** on the welcome, home, settings and plan screens, and on the cards of digital employees.
- **On a phone, nothing is cut off** in the Appearance and Language rows or next to the Digital Team title, also in Greek.
- **Settings → Plan says how many digital employees your licence covers,** instead of "nobody pays and there is no limit".

### Train your agents (v0.1.78; built, not switched on)

- **Digital Team → Train your agents,** for the administrator. Choose 1 to 20 digital employees, write the goal and something about the business, and BlackArk's development team trains them, by the month, until you cancel. €15 a month for one, €25 for up to 5, €50 for up to 10, €100 for up to 20, excluding VAT.
- **You read all of it before anything is sent.** Phone numbers, email addresses, tax, identity and card numbers, passwords and keys are covered on your own computer first. Names can remain, and the screen says so. Your chats go only if you tick them, and a colleague's memories and chats never do.
- **Nothing is sent before you pay.** Then exactly what you read goes to BlackArk, and no copy stays in the app.
- **Cancel in the app:** it runs to the end of the paid month. What you sent is deleted a week later.
- **For BlackArk:** the Control Board has a Training page: each order, its payment, its goal and its stage. Owner and admin download the package, set the stage and delete it; every download is in the audit log.
- **To switch it on:** the check-in on Cloudflare, the four prices in its settings, and a private bucket in the EU for the Control Board. Until then the app shows nothing of it.

### Help & support shows the signed proof to the administrator only

- **A staff sub-profile still sees everything they send to BlackArk,** and that BlackArk's signed proof goes with it, but not the proof itself: it speaks for the whole business.

### The app's type is Inter

- **Every screen in the app is now set in Inter,** in English and in Greek. Before, English was in one typeface and Greek in whichever one the computer had. The font comes with the app; nothing is fetched from outside.
- The desktop's set-up window and BlackArk's own pages keep the company's typeface.

### The Mac app no longer depends on one kind of build machine

- **The app for Macs with an Apple chip is the same,** and the build now checks that it is. A release builds it on GitHub's Intel Macs, so a shortage of the other kind no longer holds up everybody's installers.

### Chat with BlackArk, inside the app (v0.1.78)

- **Comes with 24/7 Priority Support.** A customer who pays for that add-on gets a chat icon at the top of the home screen, and Chat with BlackArk in Settings → Help & support. Other customers see that it is part of the add-on.
- **BlackArk's AI assistant answers, day and night.** The app says that it is not a person, and marks its answers.
- **A person answers where the assistant cannot, or when you ask for one.** "Ask for a person" is in the chat window. The assistant can hand the chat over too, and a message with no answer for 10 minutes becomes an urgent support request by itself. BlackArk's answers show in the same chat.
- **You can always read your chat,** and write to the person who has it, even if a payment fails or the chat is switched off meanwhile.
- **Before your first message the app says what goes to BlackArk:** your words, your language, the customer id, this computer's random id and the app version. Never your conversations, mail, files or keys. Only you see your chat, not your colleagues.
- **Chats are deleted 1 week after they are closed.** The privacy notice lists the chat.
- **Not open yet:** the chat stays hidden until BlackArk's assistant is connected and approved. Write to BlackArk works as before, for everyone.
- **For BlackArk:** the Control Board's Live chat page shows every chat. Staff read it, close it or take it over as a support case; the case page shows the conversation, and a case is not solved over a message nobody read. The email that a person is needed is sent again until it goes out. blackark.uk checks that 24/7 support is paid on every message, and one setting there (`chat_open`) opens and closes the chat.

### blackark.uk's check-in is ready to move to Cloudflare (Move 2; built, not switched on)

- **Nothing changes for an installed app:** every address stays, and blackark.uk on one.com passes each request on. The domain, website and email stay at one.com.
- **Records are deleted one week after a customer's service ends,** phone records included, as the privacy notice says. Paid licence rows stay, as payment records, and so does any prepaid phone balance.
- **A payment notice or an automatic phone top-up that is cut off half-way is taken up again,** and done once.
- **Purchases, limits and codes are recorded and checked in one step,** and what is deleted is checked again at that moment. A customer's payments stay on the phone ledger.
- **An automatic phone top-up is an invoice of its own,** with one block of phone time on it and nothing else.
- **Sub-profiles that end at Stripe are noted at once,** so their records are deleted a week later like the rest.
- **The Control Board says so when blackark.uk's answer is lost,** and asks you to look before doing the same thing again. It also warns when a payment stopped half-way, and shows when a card was refused for an automatic top-up.
- **For BlackArk:** one setting on one.com switches it on, and off again. The steps are with BlackArk's operations notes.

### The phone line says "connected" only while it is

- **Saving the phone settings reconnects the line, and the app now shows that** ("connecting" for a moment) instead of "connected" throughout. Two quick saves no longer leave two connections competing for the same number.

### Privacy notice: what the app asks BlackArk while you use it

- **The notice now says that the app asks whether 24/7 support, the chat and Train your agents are open to you,** and what goes with the question: the customer id, the computer's id, the app version and the signed proof. Never a name or anything you wrote.

### Tighter checks on what the app runs and on licences (v0.1.78 security fixes, 22 Dec 2026)

- **The app starts ArkAgent's own container images only as its release published them.** Each release build now carries the fingerprint of its release's image list, next to the one it already carries for its source. It checks the list when it downloads it, before every start and each time it reads it, and downloads it again if it differs. Only images in ArkAgent's own registry, named by digest, are accepted.
- **BlackArk's licence signer checks who is asking before anything else,** answers its health check without touching its records, and counts licences signed by hand apart from those re-signed automatically, with lower daily limits.
- **A licence that was re-signed automatically follows its subscription:** once the subscription ends, it is neither signed again nor confirmed.
- **Licences signed with the old key** keep renewing onto the new key.
- **blackark.uk** refuses copies, backups and archives of its own files, checks every part of what the signer returns, and answers a repeated check-in sooner.
- **A release's files cannot be replaced once its installers are out:** running the whole release again now stops instead, because those installers accept only the files they were built with.
- **For BlackArk:** deploy the licence signer first, then upload the check-in the same day.

### Security: two library updates (22 Dec 2026)

- **The library that reads HTML inside chat messages moves to its fixed version** (parse5 8.1, through hast-util-raw 9.2 and hast-util-from-html 2.1). A specially made message could have used up the app window's processor time. Nothing could be read or changed through it, and messages look the same as before.
- **The tool that builds the app moves to its fixed version** (Vite 7.3.8). The problem was in its development server, which ArkAgent never runs on a customer's computer.

## 0.1.77

### The Control Board shows an install's new version as soon as it is updated (Amgad, 19 Dec 2026)

- **An updated app tells BlackArk its version on its first start.** The check-in to blackark.uk ran once a day, and a restart after an update did not count, so the Control Board could show the old version (0.1.74 for an install already on 0.1.76) for up to a day. Every start of the app now checks in once, then once a day as before. Nothing else is sent.

### Licences are signed by BlackArk's licence signer, with a new key (Move 1; Amgad, 16-17 Dec 2026)

- **The app trusts the licence signer's new key, next to the old one** (v0.1.77). Every licence, renewal and BlackArk's every-3-days confirmation is signed by the licence signer, a service BlackArk runs on Cloudflare, which checks the payment with Stripe itself before it signs. blackark.uk no longer holds a key that can sign a licence.
- **Every install moves to the new key by itself.** At its next renewal (every few minutes while it runs) an install gets the same licence, with the same end, signed with the new key. Nothing to type, and nothing changes for the customer.
- **The old key is dropped in v0.1.78 (29 Dec 2026).** An install that is still on an old-key licence after that is renewed onto the new key the next time it reaches BlackArk: its old licence is still accepted as proof of who it is.
- **If the signer cannot be reached, nothing is signed and nothing stops at once:** the licence on file works until its own end, and the last confirmation keeps counting its 3 days.
- **The Control Board shows the signer:** every licence it signed or refused (and who asked, for one signed by hand), each customer's confirmations, and how many active installs are still on the old key. Needs `SIGNER_SIGNINGS_URL` and `SIGNER_BOARD_TOKEN` on the board.
- **A release cannot ship without the new public key.** The first-run check fails while its placeholder is in the app.

### A large attachment no longer holds up everybody else's requests (18 Dec 2026)

- **Opening a large image or file in a chat no longer pauses the server for everyone.** The server used to read an attachment out of the database in one go, and decoding an 8 MB file held up every other request on that server for 13–60ms, each time anyone opened it. It now reads and sends the file in 512 KB pieces, and the longest pause is about 3ms.
- Files of up to 512 KB are served exactly as before, from one read. A larger file now arrives as a stream with its size announced, so if it is withdrawn while it is downloading, the download stops with an error instead of delivering part of the file.

## 0.1.76

### A support request can always be written (Amgad, 19 Dec 2026)

- **"See what will be sent" no longer stays greyed out.** It needed at least 3 characters in the subject and 10 in "What happened", and said nothing, so a short request could not be sent. Any subject and any words will do now. If one is empty, or the email address before activation is not an address, the button says which, in Greek too.

## 0.1.75

### Phone add-on in the app, from Amgad's test (15 Dec 2026, #53, #55, #56)

- **"Buy phone answering"** (Settings, then Connect your Data) opens the payment page for the add-on and the first €23.40 of talk time, at BlackArk's own prices only. If the payment cannot be started (for example a price switched off at BlackArk), ArkAgent now says so, says nothing was charged, and offers Help & support, instead of opening a bare error page. The old copy-and-send request and its supplier-cost sentences are gone, in Greek too.
- **Phone approval has a real switch: Admin, then Phone approval.** It needs the phone answering add-on and a phone line set up; until then the switch shows off, with what it needs. Every change is in Admin, then Audit. Settings, then Phone approval now tells an administrator where the switch is, and tells anyone else which administrators can turn it on.
- **Every digital employee knows the phone add-on:** incoming calls, outgoing calls, how to buy it, that an administrator allows outgoing calls under Settings, then Connect your Data, then Phone line, and that each call waits for the person's approval in Requests. Refusals about outgoing calls and the phone balance name that same place, not "Settings, then Phone line", which never existed.

### A trial file left in the import folder goes in again (Eurodiagnosi, 18 Dec 2026)

- **The signed trial file BlackArk staff leave in ArkAgent's `import` folder is taken in once the administrator signs in.** Since sign-in per person (v0.1.54) the desktop sent it with no sign-in, the server refused it, and the import log said "unreachable" at every start, on every install. Now the app hands it to the server with the administrator's own sign-in. The trial activates the install, so the Activate screen does not appear, and the trial's employees are set up.
- The server checks BlackArk's signature exactly as before. A file it refuses goes to `import\refused` with the reason in `import.log`, as before. While nobody is signed in, the log now says the file is waiting for an administrator.

## 0.1.74

### The phone agents know the centre (Amgad, 18 Dec 2026, #149)

In Settings, then Connect your Data, then Phone line, for each number:

- **Centre information**, up to 4,000 characters: branches and addresses, opening hours, how results are collected, preparation for common tests, approved answers to the usual questions. Only an administrator can save it. The phone agents get it on every call, after their rules and standing instruction, marked as facts for answering callers that never change those rules. It is a setting on this computer, not part of a signed trial file, so it can be kept up to date without re-signing. Write only what any caller may hear. The audit log records that it changed, never what it says.
- **After-hours greeting**, up to 300 characters. Outside the opening hours set on the number, the call opens with it. Left empty, the normal greeting is used, as before.
- Hidden control and formatting characters (direction marks, zero-width and tag characters) are refused in both greetings and the centre information, so what the administrator reads back is what the agent gets.
- While AMKA blocking is on, an AMKA-shaped number is refused in the greetings and the centre information, since any caller can hear them.

### Phone service: more carriers than one (Amgad, 16 Dec 2026, #109)

Only BlackArk's phone service changes; the app does not, and needs no update.

- **A line can be on a SIP provider** (Zadarma, Yuboto, didlogic, DIDWW, a Greek operator's trunk or a PBX), through a Twilio SIP Domain, on its own unguessable SIP address (PR 250).
- **A line can be at SignalWire, Telnyx, Plivo or Vonage** instead of Twilio. Calls in and out, the prepaid balance, the Greek sentences, the hand-over to a person and the per-minute charges work as on Twilio. Each carrier's messages are checked against its own signature and refused otherwise. None has been tried on a real call yet: each needs COO's account set-up and the test calls in the phone service's README before a customer's line moves to it, and the customer gets 30 days' notice first.
- **A line's carrier is not changed while it has a call.** Idle audio connections are closed, and oversized messages refused.
- **The Control Board shows every line on the phone service,** with its carrier and SIP connection, on the Phone numbers page and the customer's page. Needs `BOARD_TOKEN` on the phone service and `RELAY_LINES_URL` and `RELAY_BOARD_TOKEN` on the board.
- **The data processing agreement names the phone service's host and the carriers** as sub-processors.
- **A deploy of the phone service can no longer wipe its account settings.** Its settings file had placeholders (the Twilio account id, each new carrier's ids, the alert email) that replaced the live values on every deploy: on 17 Dec the Twilio routes answered 503 for a minute. They are now set once with `wrangler secret put`, which a deploy never touches; a test fails the settings file if one comes back. COO: set `ALERT_SMTP_USER`, `ALERT_FROM` and `ALERT_TO` that way if the alert email is wanted.

## 0.1.73

### From Amgad's test of the Chief of Staff (16 Dec 2026)

- **The Activity report works out of the box, for administrators.** The built-in Activity report may now read this install's own record of what each digital employee did and what was refused. Before, it was refused on every new install until an administrator found the switch. Because that record is the administrator's, the report answers only an administrator; staff are told so. An administrator can still switch it off: Admin, then UI Components, then Activity report, then May read. Installs that already have it get the same once, unless an administrator had already switched it off.
- **A refusal says where the switch is.** When a report's data is not allowed, the message names the exact place, instead of "an administrator grants each function to each component".
- **Employees no longer invent menu paths.** Every digital employee knows where the administrator's switches are, and says it does not know, pointing to Help & support, rather than describing a screen it has not been told about.
- **Asking a colleague works properly.** When a lead asks a colleague (for example, the Chief of Staff asking for a status update), the colleague now reads the conversation as somebody else's, with who said what. It answers for itself and does not hand the work on. Before, it read the lead's replies as its own: one answered as the Chief of Staff, and another started asking its colleagues for the report itself.
- **Only a real answer is passed back.** What a colleague says while it is still working ("let me check…") is no longer passed on as its answer. If it stops without answering, the lead is told it did not finish, instead of waiting for ever.

### Control Board: licences signed outside Stripe show up (Amgad, 16 Dec 2026)

- **Licences seen at check-in:** blackark.uk now keeps what each licence key or trial activation code grants, from the check-ins it proved: plan, digital employees, add-ons and until when. The key itself is never kept. The Control Board shows it, so a customer whose key BlackArk signed outside Stripe (a trial like Eurodiagnosi's, or one signed by hand) shows as paid with its plan, and the key appears on their timeline. Needs the upload of `checkin/` (`index.php`, `lib.php`, `export/index.php`) and a board redeploy.

### Control Board: a new case from the app is emailed to General@ (Amgad, 15 Dec 2026)

- **New case email:** when a customer opens a case in the app, the board emails General@blackark.uk with the case number, the customer, the subject and the message. A case is never lost if the email fails, and a resent request emails nothing new.
- **"We received your case":** from app 0.1.72 on, a case carries the signed-in person's own address. The board emails them "We received your case #N" in their language, and staff replies reach them by email as well as in the app.
- **Low-balance email for a balance paid by invoice:** on a customer's page, owner and admin can set the phone account's email address and country (Phone balance → "Low-balance email: address and country"). A checkout sets them itself, but a balance credited by hand had none, so its low-balance email never went.
- **When it starts:** it uses the same sending as staff replies, so it starts once the board may send mail (`REPLY_EMAIL = "on"`, with Mail.Send granted for General@ only). Replies to customers then go by email too.

## 0.1.72

### Phone: outgoing calls, real phone approval, buying it in the app (Amgad, 15 Dec 2026)

- **Outgoing calls.** A digital employee can ask to phone a Greek landline or mobile and say why. Nothing is dialled until a person approves that one call in Requests. An administrator first allows outgoing calls under Settings, then Phone line (off by default).
- **The phone service places and pays for outgoing calls itself.** It refuses premium-rate, short and foreign numbers, checks the prepaid balance before each minute, and allows at most 2 calls at once and 50 a day. A landline costs €0.140 a minute and a mobile €0.193, excluding VAT. This needs the phone service update; until then a call request says the line did not answer in time.
- **On an outgoing call** the employee says who it is and on whose behalf, never sells, and ends the call when asked. Outgoing calls appear in the call log, and every one is in the audit log.
- **Phone approval rings your real phone.** Once the phone line is set up, an administrator switches it on under Settings, then Phone approval. A waiting request rings the owner through the line, and they answer with their PIN and the keypad. Device control and payments are still never approved by phone. The call describes the request in ArkAgent's own fixed words; the details are in Requests.
- **"Add phone answering"** in Settings, then Phone line, buys the phone answering add-on from inside ArkAgent. It opens BlackArk's payment page for this computer, and the Phone line settings open by themselves once it is paid. Nothing to copy and send.
  - With a licence, the add-on joins the existing subscription (by the year on an annual plan), and the renewed licence arrives by itself.
  - On a trial it has its own subscription, and a licence bought later carries it.
  - The first €23.40 of talk time is paid with the add-on. If BlackArk can't be reached, ArkAgent says so plainly and opens nothing.
  - On a trial, if the add-on's payments stop (Stripe marks it unpaid or paused, or a failed payment is not made good within 14 days), the add-on turns off; paid again, it is back.
- **A trial can come with prepaid talk time.** BlackArk can put a phone balance in a signed trial; it is credited once, at the trial's first check-in, with the email that gets the low-balance warnings.
- **Automatic phone top-up:** when the payment is refused (for example an older account with no address once VAT is on), nothing is charged. The top-up is tried again at the next low balance, the customer gets the low-balance email to top up by hand, and the Control Board shows the failure and its reason.

### Plans

- **Annual plan at 20% off:** blackark.uk's buy page offers Monthly or Annual (−20%) for Ark Agent and Ark Team, paid once a year, with the phone add-on billed yearly too. Sub-profiles on an annual plan are billed by the year (€144 each). Live once the yearly prices are set up.
- **Annual plans are not refunded** and run to the end of the paid year: the Control Board refuses a refund on one, and cancels it only at the end of the paid year. The terms explain this, and the app's "Buy a licence" says you can pay monthly or yearly.
- **Removing a staff sub-profile never raises what is billed,** even when a payment had failed or free sub-profiles had ended.

### Settings and support

- **Live voice** can be switched on by an administrator in Settings, then Models: choose the speech model (the small one by default) and use one of your model connections or enter a key. The key is stored encrypted and never shown again. Voice calls speak and understand the app's language, Greek or English.
- **Help & support:** a case now also carries the sign-in email of the person who sent it, so BlackArk's answer reaches them. The screen shows it before sending, and the case gets an acknowledgement by email.
- **Giving a digital employee Video editing or the business data tools** now says that staff who use that digital employee can use them too.

### Reliability and security

- **Linux without systemd:** ArkAgent now runs its containers' health checks itself when Podman cannot (no systemd, or the cgroupfs manager), so the services that wait for the database start instead of waiting for ever (DT Lab, 14 Dec).
- **A lead reading a colleague's details** gets its name, job, owner, where it runs and its skills, never its standing instructions, so hidden text in a page or file cannot use it to send them out.
- **Every activated desktop install reports once a day to BlackArk** (counts only, as the privacy notice says), not only installs with a trial profile, so licence and trial-code installs no longer look stale on the Control Board. blackark.uk accepts the install's licence key or trial activation code as proof, checked against BlackArk's own keys.

### Control Board

- Shows when each source was last updated, and warns when the check-in data is more than a day old.
- Each phone add-on bought in the app opens a case and shows on the customer's page, where its subscription can be cancelled.
- Outgoing calls appear in a customer's phone ledger as landline and mobile rows.

### Privacy notice and terms

- **Privacy notice** (updated 15 December 2026): a new row for buying a plan or an add-on; the phone line row covers outgoing calls (the number dialled, what for, who approved it, the minutes); Help & support includes the sender's sign-in email; the model provider may keep copies of conversations under its own terms.
- **Terms:** a section on buying the desktop product from BlackArk (VAT on top, reverse charge for EU businesses) and on annual plans.

## 0.1.71

### From Amgad's test of v0.1.70 (15 Dec 2026)

- **Video editing works on the desktop again,** and so does the business files folder (`ArkAgent\data\in`). Both had been off on every desktop install since per-person sign-in. Vitrina now gets its video tools.
- **Terms at first sign-in:** everybody on a desktop install accepts the terms at their first sign-in, the administrator included (Amgad's decision). Until now nobody was asked on the desktop.
- **The main digital employee can propose new ones:** the lead of the administrator's team can propose a new digital employee in a conversation. The person approves each one before it is created.
- **GPT-6 and other newer OpenAI models** work for chat and tool calls, chosen in Settings, then Models, or when the desktop is set up.
- **Plan:** the digital employees row reads, for example, "2 of 5": how many there are, of how many the licence allows. It used to read "0 of 15 working now".
- **ArkAgent's own features first:** every digital employee knows them (phone answering, Vitrina and Video editing, staff sign-in, new employees, Help & support) and offers them first. It never names or recommends an outside product or company for something it can't do.
- **Websites that refuse automated visitors** are not worked around. The employee says so, and offers what works: paste the text, put the files in its folder, or use the business's own source.
- **Vitrina:**
  - it works without a Writing Editor and never asks for programs to be installed;
  - if Video editing is off, it says where to turn it on;
  - Video editing in Settings names Vitrina and links to it.
- **Phone add-on price:** the estimate and the activation request show only what the customer pays: €20 a month with one local number, and incoming calls at €0.129 a minute from a prepaid balance, excluding VAT. A call passed on to a person costs €0.140 a minute more to a Greek landline, or €0.193 more to any other number. No supplier costs, "ask for a quote", speech model or currency rate. Outgoing calls are marked as not offered yet.
- **Phone approval** is listed in Settings only where it really works.
- **Remote staff:** after the switch is turned on, the screen moves on from "Connecting to BlackArk's relay…" to connected, or to the reason it can't connect.

### blackark.uk checkouts: English, with VAT added (Amgad, 15 Dec 2026, #240)

- **English:** every payment page that blackark.uk opens is in English. That covers plans, the phone add-on, more numbers, phone top-ups, private servers, 24/7 support and sub-profiles. So are its own fields (the automatic top-up choice, the company name).
- **VAT on top:** VAT is added on top of the prices, which stay exclusive of it. For a customer in Greece, €100 becomes €124. Automatic phone top-ups add it the same way.
- **Reverse charge:** a business can give its VAT number on the page, and an EU business outside Greece then gets the reverse charge.
- **Billing address:** it is now asked for on every payment page, because the VAT depends on it.
- **Existing subscriptions:** subscriptions bought before this change get VAT on renewal only once they are switched over in Stripe.

## 0.1.70

### The desktop app runs only its own release's code (Amgad, 8 Dec 2026)

- **Only its own version:** a release build of the desktop app downloads only its own version, from blackark.uk, and keeps it only when it matches the fingerprint built into the signed app.
- **Checked every start:** before every start, it compares the files it took from that release with the release and puts back any that differ. It does not start files of another version than its own.
- **No other download location:** the computer's own settings can no longer point it at another download location.
- **Limit:** this checks the release's own files, not packages installed beside them.

### A paid licence is confirmed with BlackArk at least every 3 days (Amgad, 8 Dec 2026)

- **What happens:** a licence key that renews itself now needs BlackArk's signed confirmation at least every 3 days. ArkAgent asks for it with its daily renewal. A cancelled or refunded subscription gets no confirmation, so ArkAgent stops within 3 days. While a failed payment is being retried, confirmations go on, as the grace days did before. The confirmation is dated by BlackArk, so a computer clock that is a little off does not matter.
- **When it can't confirm:** ArkAgent shows "could not confirm your licence" and checks again by itself every few minutes. Conversations and settings are kept.
- **Not affected:** licence keys issued for use offline, without a renewal address.
- **blackark.uk:** `renew/` now sends that confirmation with every answer while the subscription is active. It must be uploaded before this version reaches customers.

### Activation is checked more strictly (Amgad, 8 Dec 2026)

- ArkAgent now re-checks a stored licence, trial code or trial setup file against BlackArk's built-in keys every time it reads it, and what an unlock code changed counts only while the signed code behind it is kept. Anything that no longer matches what BlackArk signed counts as not activated, until a genuine key or code is typed in again. A trial unlock code entered before this version can be typed again once to keep it.
- The desktop app starts its server with only its own settings. Settings for ArkAgent, Bun or Node that come from the computer's own environment are left out; a company's own certificate setting is still passed through.

### Only BlackArk's own keys activate ArkAgent (Amgad, 8 Dec 2026)

- **What was possible:** on a desktop install, three settings in ArkAgent's own settings file could add a signing key: `ARK_LICENSE_PUBLIC_KEY`, `ARK_TRIAL_PUBLIC_KEY` and `ARK_SELF_SERVE_TRIAL_PUBLIC_KEY`. Someone who edited that file could sign their own licence or trial code, and ArkAgent accepted it.
- **Now:** ArkAgent trusts only the keys built into the release, and no setting adds one.
- **Proof:** a new first-run case puts a home-made key in all three settings and types a licence signed with it. Activate refuses it, and nothing opens.

## 0.1.69

### The Sign in button works the first time (Amgad, 8 Dec 2026)

- **What happened:** signing in worked on the server, but the app kept its earlier answer, "nobody is signed in", and sent the person straight back to the sign-in screen. The button seemed to do nothing until ArkAgent was restarted.
- **Now:** signing in drops what the app read before it (who is signed in, their team role and the activation state), so the next screen asks again.

### Every release now passes a new customer's first minutes, in a real browser (Amgad, 8 Dec 2026)

- **What it does:** a new check starts the real server with the desktop's settings and the built app, then a browser goes through:
  1. making the administrator;
  2. the welcome;
  3. activating with a licence key;
  4. reaching the home screen.
- **Two cases:** a new install, and a reinstall over a surviving database. A restart part-way through must reopen on the step still to do.
- **Releases:** it runs on every change and in every release's own checks. A release that fails it never reaches signing.
- **Proof:** it fails on v0.1.68 (stuck on the sign-in screen) and passes with the fixes.

### Sign-in no longer goes round in circles on a new install (Amgad, 8 Dec 2026)

- **What happened:** a new or reinstalled ArkAgent had both the terms to accept and activation still to do. After a successful sign-in, the terms screen sent the person to Activate, and Activate sent them back. The Sign in button seemed to do nothing, and after a restart the window said "Too many redirects".
- **Now:** the steps after sign-in come one at a time, in order:
  1. the terms;
  2. onboarding;
  3. a staff member's own password;
  4. activation.

  Only the first one still to do opens, and it stays open until it is done.
- **Also:** the Activate screen now stays put when it briefly cannot read the activation state, instead of sending the person away and back.

## 0.1.68

### Vitrina: a 3D map flyover of the area, drawn on the computer, free (Amgad, 6 Dec 2026)

- **`make_map_intro`, part of Video editing.** It draws a 5 to 12 second 3D flyover (8 by default) and saves it as `media/in/maps/<name>.mp4`, to open the video as its first piece. Vitrina puts the outside photos next and the inside photos after them.
  - The flyover starts high above the area with the neighbourhood names.
  - It turns and comes down, showing the names of the nearby streets and main landmarks (churches, schools, hospitals, metro stations, parks, museums).
  - It ends at street level in front of the property and holds on its outside. The property's building is in its own colour, with a pin.
  - The end viewpoint is chosen so that no other building stands between the camera and the property, about 40 m away and on a street where possible.
  - Buildings are raised to their height, with floor lines when seen close.
  - Names are as written locally, or in Latin letters for foreign buyers and guests.
  - The place comes from latitude and longitude, or from a map link the person pastes. The link is only read, never opened, and there is no address lookup.
  - The map comes from free, open map data. Commercial use is allowed, with no key and no account.
  - Only the few tiles around the place are fetched (at most 9), from that service's host only.
  - The drawing is done in software on the computer, with no graphics card, browser or added library.
  - The map's licence requires the credit "© OpenStreetMap contributors", which is drawn into every frame, inside both the 9:16 and 16:9 crops.
  - The person approves each map on a card that shows the place and says that the map service sees which area was asked for.
  - Where the open map has no buildings mapped, the flyover shows roads and land, and Vitrina says so.
- **The privacy notice** has a line on the map request: the service sees the area, the computer's internet address and that the request comes from ArkAgent. The data-protection record lists the map service as a recipient.
- **Hardened against map data that anyone can edit** (Security Engineer, v0.1.68):
  - Every caption, subtitle, card and map name is drawn literally (no `%{…}` expressions).
  - A time limit now ends FFmpeg for good.
  - Building heights are kept to 0 to 300 m.
  - A tile over 60,000 features (all layers together), or over 4 MB once unpacked, is refused. It is unpacked a piece at a time, so a small packed reply cannot fill the memory.
  - A map that cannot be drawn ends the step at once.
  - The whole map step has an 8-minute deadline.
  - Control, format, invisible, filler and private-use characters are taken out of names, judged on whole characters.
  - The names used are listed for the person to check, marked as data from the open map and not as instructions.

## 0.1.67

### Vitrina Property Video: listing videos with a Greek voice-over, at no cost (Amgad, 6 Dec 2026)

- **A new digital employee for estate agents, Vitrina Property Video**, in the marketplace under Marketing. Give it a listing's description and tell it which photos in `ArkAgent/media/in` to use; it sees their names, not the pictures. The photos, the voice-over and the video stay on the computer; the listing text and the script go to the AI model the business has connected. It writes a Greek or English script that fits 30, 60 or 90 seconds, makes the voice-over, times the captions to it and renders the video in 9:16 for Reels, Stories and TikTok and 16:9 for portals and YouTube. A check skill compares every figure with the listing, asks for the energy class, and requires virtually staged photos to be marked as such on screen. A post-text skill writes the Instagram, Facebook and portal text.
- **Voice-overs from the computer's own voice (`make_voiceover`).** This is part of Video editing; nothing is installed, no key is needed and nothing leaves the computer.
  - Windows uses its Greek voice (Stefanos, from the Greek language pack). A Mac uses Melina, Linux uses espeak-ng.
  - The person approves each voice-over on a card that shows every word, and is told when it replaces a file.
  - The script reaches the voice through a file, never through the command line. The voices are started by their full path, and a voice-over longer than 90 seconds is refused and not kept.
  - The tool answers with the file, its length and subtitles timed to it, ready for `render_video`.
  - When the computer has no voice for the language, it says how to add one.
- **Turning it on:** install Vitrina from the marketplace, then turn on Video editing for it in the desktop app (Settings, Connect your Data, Video editing). Every render still waits for approval, and nothing is published.
- **Tourism properties too (Amgad, 6 Dec 2026).** Holiday rentals, villas, apartments and small hotels: the script is written for guests (capacity, amenities, how to book, no sale price). The check asks for the registration number the listing must show (ΑΜΑ for a short-term rental, ΜΗΤΕ for a hotel), exactly as the user gives it.
- **Voice-overs in Greek, English, German, French and Italian,** with the computer's own voice for each; when a language's voice is missing, Vitrina says how to add it.
- **A location intro:** a map picture of the area that the agency provides opens the video, zooming in with the area's name. Vitrina never draws or invents a map. A 3D map flyover is not included: the 3D map services checked do not allow their maps in downloadable marketing videos for Greek addresses.
- **Not included:** a presenter on camera, a copy of the agent's own voice and virtual staging. They need a paid outside service and are proposed separately as an add-on.

## 0.1.66

- **Security: a digital employee's shell (Security Engineer, 5 Dec, B1).** Every shell command an employee wants to run now waits for a person's approval by default, as paying and sending already did; an administrator can relax this in the rules. A deployment whose administrator had saved their own rules gets the shell rule added once, on updating; removed afterwards, it stays removed. On a person's PC a shell can reach the computer's own services and the office network, which the browser's block on private addresses does not cover, so a planted instruction must not get a quiet shell. Each desktop install also has its own database password now instead of the one every install shared; an existing install gets its own on its first start after updating, before anything else connects.
- **blackark.uk: Security Engineer's full check (5 Dec).** A licence checkout that does not come through a signed buy link (an old Payment Link anyone can add a customer id to) is held for BlackArk to check, not signed. A purchase BlackArk refused, or a licence it stopped from the board, never comes back by itself when Stripe takes the next payment. Sub-profiles bought on their own checkout no longer write a licence row, which used to hold the same customer's later Ark Team purchase and count as paid. Changes made on the admin page are logged in blackark.uk's action log, as the board's are. PHP errors are never shown to visitors. Needs the upload of `checkin/` (`lib.php`, `stripe/`, `board/`, `admin/`, `support/`).
- **Security: two library fixes (5 Dec).** The sanitizer used for diagrams in chat moves to 3.5 (an advisory about a setting ArkAgent never turns on), and the WebSocket library to 8.23 (an advisory about a peer flooding pings; ArkAgent only connects out to known services). Neither could be reached, but the weekly dependency check would have failed on them. The iOS app's build tool carries 20 advisories about its archive library (unpacking crafted archives); it only unpacks the tool's own templates on a build machine and nothing of it ships in the app, and the fixed line does not run under Bun, so this is a written decision until the tool moves (security/audit-allowlist-ios.json).

- **Control Board: manage every customer, not only see them (Amgad, 4 Dec).** An owner or admin can now, from a customer's page on the board, issue, extend, cancel, release or refuse a licence; credit or correct the phone balance and switch automatic top-up; attach, free or clear a phone number; attach or stop a private server; set or free sub-profiles; and in Stripe cancel, undo a cancellation, pause, resume, change the quantity or plan, retry an unpaid invoice and refund. One person is enough, refunds included. The board checks each action is on that customer's own record, asks "I am sure" before anything that costs money or switches something off, and logs it in its audit log and in blackark.uk's (`board_actions`). New pages list every phone number and private server. blackark.uk: `checkin/board/` (new), signed with `board_secret`; the export adds numbers and servers without any token or key. The board needs `BOARD_SECRET` and a restricted Stripe write key; until they are set it stays read-only. Every release and feature from now on is reflected on the board in the same PR, and a test fails one that is not. No app change.

## 0.1.65

- **Phone: a call centre (Amgad, 4 Dec, for Eurodiagnosi).** A number can be answered by several digital employees: each new call goes to the one with the fewest calls at that moment, so five employees take five calls at once, one each, and a sixth caller is still answered. A business can also have more than one number, each a line of its own with the token BlackArk gives for it and its own employees; a further number keeps the business's speech key when none is typed. Settings shows each number, who answers it, and in the call log which number and which employee took each call. A line saved before this keeps working unchanged.
- **Phone: order more numbers in the app (Amgad, 4 Dec).** Settings, Phone line shows the monthly price of one more number and opens BlackArk's payment page for it. Each paid number is set up by BlackArk within 1 working day; the app then offers it ready, and the administrator ticks who answers it. Its line token comes from BlackArk to this install alone, with its proof, and is never shown. Calls on every number use the same phone balance. blackark.uk: `checkin/phone/numbers/` (new), the buy page's `&number=1`, the webhook's `phone_number` orders, and a Phone numbers list in `checkin/admin/` where staff attach each number and its line token. Not sold until `stripe_buy.number` and `phone_number_monthly_cents` are set in `config.php`. Security Engineer, 4 Dec (N1, N2): a number's line token goes only to a proof that has not ended and only to the one install where the administrator first sets it up, never to a screen merely showing the list (another computer of the business sees the number as answered elsewhere; BlackArk re-attaching it frees it); it is kept sealed on blackark.uk with a key from `relay_secret` and erased when the number is cancelled, and the admin page then says to remove its line at the relay.
- **ArkAgent, one digital employee for €50 a month (Amgad, 4 Dec).** BlackArk's buy page now offers ArkAgent beside Ark Team's 5, 10 and 20 tiers, so a customer whose trial ended can buy one digital employee alone, with or without the phone add-on. An ArkAgent licence allows exactly one digital employee; adding a second says to choose Ark Team. An install already above it keeps every employee and only cannot add more. Not offered until `stripe_buy.agent` is set in `config.php`, with the same price in `stripe_prices` as `['plan' => 'agent', 'seats' => 1]`.
- **Signing: a re-signed trial can add named employees (Amgad, 4 Dec, for Eurodiagnosi).** `resign-profile … --add-employees <file.json>`, and `-AddEmployees` on the Windows script, append employees after everyone already approved, who stay as they were. `docs/trials/phone-agents-el.json` holds five phone agents built on the Front Desk role, for Eurodiagnosi's call centre (15 named + 5 = Ark Team 20). No app change.

## 0.1.64

- **The default Claude model is `claude-sonnet-4-6` (DT Lab, 2 Dec).** `claude-sonnet-4-5` retired on 30 Nov 2026, and it was still the default of the LangGraph, LangGraph (AG-UI) and Mastra agents and of the copilot. So on an Anthropic setup with no model chosen in the app, the first message failed with a 404 ("model … was not found"). A model chosen in Settings → Models was never affected. A test now fails the build if a retired Claude model name appears in the code. The desktop app's Anthropic setup now writes `claude-sonnet-4-6` too; an existing install picks it up on its first start after updating.
- **Reinstalled over a surviving database: no more dead end at "Create administrator" (DT Lab, 2 Dec).** When the engine's data outlived an uninstall, the screen offered to make the administrator, and the server refused with "This ArkAgent already has its administrator." every time. Now the screen asks the server again and turns into signing in, saying why. An account made whose sign-in then fails is retried as a sign-in, not made a second time. The refusal itself came from a database whose only person was a former sub-profile (its administrator deleted): set-up tried to keep that person as the owner. It now makes a new administrator beside them, and removes any such leftover sub-profile with its old password and sign-ins (as Remove does), so none comes back without the new administrator adding it.
- **NVIDIA as a model provider, with your own key (Amgad, 2 Dec).** Settings → Models → Add now offers NVIDIA (`https://integrate.api.nvidia.com/v1`). The person types their own key in the app; the model list comes from NVIDIA's own answer, so no model is built in. Mercury (Inception, `https://api.inceptionlabs.ai/v1`) was already there and suggests `mercury-3`.

## 0.1.63

- **blackark.uk: free sub-profiles for a customer's trial (Amgad, 2 Dec).** `config.php` can give one customer a number of sub-profiles free until a date (`subprofiles_free`). They count as paid with no checkout or charge. Beyond them only the extra ones are bought. After the date the app suspends them until they are paid. Uploaded with `checkin/`, no app release.
- **Signing on Windows, in one step (2 Dec).** `scripts/windows/sign-trial-with-licence.ps1` signs a new trial file from the approved profile with only the dates new (`resign-profile`), then the licence for the same customer ending at the same moment (`sign-license-for-trial`, written only to a file), and checks both against the keys the app and blackark.uk trust (`check-trial-licence`). It prints no key.
- **Signing: a licence key can carry Ark Team's tier.** `bun scripts/ark-trial.ts sign-license … --max-agents 5|10|20`. The app has read it since v0.1.49; a key without it counts as 5 per seat. With a trial file, this gives a trial at Ark Team 10 or 20 (docs/trials/README.md).

- **No outside service is named on any screen (Amgad, 1 Dec, standing rule).** The app-connection pages, the phone estimate, the Ark Private Server offer and the server's messages now say "BlackArk's connection service", "the app directory" and "the payment provider", in English and Greek. Model providers whose keys a customer brings, and apps a customer connects, keep their names. A test fails the build if a name comes back.
- **The phone line in the privacy notice (Amgad, 1 Dec).** A new row says what BlackArk keeps for a phone line (the line, the balance, each call's reference and minutes, the billing country and the email for the low-balance notice) and that BlackArk never keeps the audio or what is said, that its own systems never keep a caller's number, and that the communications provider keeps its call records for billing. Kept while the company has the line and for 1 week after.
- **The low-balance phone email is on, in the v1.3 wording (Amgad, 1 Dec).** It now says "add €23.40 of phone time (excl. VAT)" / "προσθέστε 23,40 € χρόνου ομιλίας (χωρίς ΦΠΑ)" instead of "5 hours". **Live set-up:** in blackark.uk's `config.php`, set `'phone_low_email' => true`.

## 0.1.61

- **A simpler privacy notice (Amgad, 1 Dec).** The in-app `/privacy` notice no longer names any outside service and says that all services in ArkAgent are offered and managed by BlackArk. It makes no promise about where processing takes place, and drops the hosting details from a design that was never deployed (Western Europe, 35-day backups). What is collected, why, and for how long is unchanged.

## 0.1.59

- **The Windows installer builds again (v0.1.58 had none).** The FFmpeg build that ArkAgent ships for video editing on Windows was deleted by its publisher, so v0.1.58's Windows installer could not be made, and v0.1.58 shipped no installers. v0.1.59 pins the current build of the same LGPL FFmpeg 8.1.3, checked by its SHA-256. Everything else is as described for v0.1.58.
  - **This is the first version that updates itself.** It is built with the company's release address, so installed copies of v0.1.59 and later update by themselves; earlier versions need one manual install.

## 0.1.58

- **Phone time at the Partner Pack v1.3 rates, only (Amgad, 30 Nov).** Calls are charged from the prepaid balance at EUR 0.129 a minute incoming, 0.140 to a Greek landline, and 0.193 to a mobile. The old 0.078 / 0.088 / 0.139 are gone from billing.
  - The prepaid block stays EUR 23.40. The app and the buy page call it "€23.40 of phone time" ("23,40 € χρόνου ομιλίας"), not "5 hours".
  - "Low" is still the last hour at the mobile rate, so it is now EUR 11.58.
  - **Live set-up:** in blackark.uk's `config.php`, set `phone_rates_mils` to 129 / 140 / 193 and `phone_low_mils` to 11580, or remove both to use these defaults.
  - The low-balance email's wording changes only after Amgad's yes.

## 0.1.57

- **A lock in front of blackark.uk's admin page (Amgad, 30 Nov).** Before `/checkin/admin/` shows anything, even its sign-in form, the browser asks for a separate user name and password.
  - They are set in `config.php` (`admin_lock_user`, `admin_lock_hash`). Until both are set, the admin page answers nobody.
  - Wrong answers count with the sign-in's own limits. It is only ever asked over https.
  - Upload `checkin/admin/.htaccess` with it.

- **ArkAgent updates itself (Amgad, 26 Nov).** Every installed app checks the company site for a new release 10 seconds after it starts, then every 4 hours. The check starts before anything else, so a release that fails later in start-up can still fetch its fix.
  - This covers administrator and staff computers alike.
  - When a new release is there, the app downloads it, installs it and restarts at once. The app's server and digital employees then follow the new version, as after a manual install.
  - An update is installed only if it is signed with BlackArk's update key, and only if the signature names the version it was signed for, so an older build cannot be passed off as new.
  - Each release writes `update.json` and the signed update files beside its installers. They work once uploaded with the release to the downloads site.
  - The update key never reaches a build. A separate release job signs the finished files, with the key held in a GitHub environment that only `main` can use and that a person approves for each release.
  - A bad release is replaced by publishing a newer, fixed one. Taking `update.json` off the site pauses updates.
  - Windows, Apple Silicon Macs and all Linux installs update themselves. On Linux, a .deb or .rpm install asks for the computer's password to install the new package; the AppImage does not.
  - **This is the first release that can update itself.** Computers on an earlier version need one manual install from blackark.uk.

- **Free 7-day trial from the app, with nothing to wait for (Amgad, 26 Nov).** On a new computer, the Activate screen offers "Start a free 7-day trial".
  - The administrator writes their name, company and email, and types the 6-digit code blackark.uk emails them.
  - ArkAgent starts 7 days of Ark Team with 5 digital employees per person.
  - From there everything is automated: buying through the signed link, the licence key arriving by itself after payment, sub-profiles and add-ons.
  - One trial per email, per computer and per company email domain (free-mail addresses excepted), and requests are limited.
  - The trials are signed by a separate blackark.uk key. The app, the relay and blackark.uk trust it only for a 7-day Ark Team trial without add-ons.
  - **Needs** the key made and set on blackark.uk, and its public key added to the app. Until then the trial form does not show.

- **Security fixes from the full review of v0.1.56 and the independent assessment of blackark.uk (26 Nov).**
  - **The wrong-password lock holds for web forms and disguised requests too.** Sign-in accepts only a request whose type is exactly the app's own JSON, and the sign-in library reads exactly what was counted.
  - **Device control from another computer asks the administrator's own screen first (Amgad, 26 Nov).** While the administrator's account is used from another computer (the office network or the relay, in the last 15 minutes), anything that reaches their own Chrome or Edge on this computer asks first in a native window: a chat with an employee working there, a click, a screenshot, the live view. The window names the account, how it connects, and that a yes lasts 10 minutes. Deny is the default button. Questions are limited: none for 2 minutes after a Deny, and at most 5 in 10 minutes. If ArkAgent is not open on this computer, it is refused. Folders, edits and commands already asked there.
  - **A password change signs out every other session,** through every route, including the sign-in library's own.
  - **Staff models are checked when they are used, not only when they are saved.** A sub-profile's model must be reached over https, at a public address, on every call and every redirect. A name pointed at the office network after it was saved is refused, and so are the benchmarking, multicast, site-local and reserved ranges. A sub-profile no longer sees which local models run on the administrator's computer.
  - **A join code names only BlackArk's relay.** A code that sends staff computers to any other relay is not accepted.
  - **The buy button opens a link signed by blackark.uk** for this install's customer, only after blackark.uk has checked the install's licence key or trial. Until blackark.uk has the new pages, it opens the old link.
  - **BlackArk's staff relay forgets an office by itself** 30 days after its computer last connected.
- **blackark.uk (`infra/blackark-checkin`; COO uploads after Amgad's yes):**
  - the buy page opens a checkout only with a signed link (`buy_requires_token`, on by default). Customers on older apps update ArkAgent before buying. If it is switched off, a licence bought through an unsigned link, or under a customer id another payer holds, is held for BlackArk to check;
  - a licence key or trial that ended more than 30 days ago no longer opens Ark Private Server, 24/7 support or sub-profiles, unless the customer pays. Sub-profiles are bound to an install only with a current one. A trial unlock code is never proof;
  - check-ins must carry the signed trial profile, and only signed installs count as a second install;
  - renewals, private servers, 24/7 support and support replies are limited per internet address too. Every address kept for a limit (sub-profile changes and the admin sign-in included) is a keyed hash, for an hour at most;
  - the licence key page stops showing the key two days after payment;
  - its tests run in CI.
- **Privacy notice:** the support board runs on Cloudflare Workers with a Cloudflare D1 database (not an EU server through a tunnel); what the relay keeps, and for how long; request limits on blackark.uk.
- **The relay** upgrades offices it stored before this version, so they keep working and expire after 30 days too.

## 0.1.56

- **Staff outside the office (Amgad, 25 Nov, #149).** Settings → Team → "Let my staff sign in from outside the office".
  - Off until switched on. Staff working from home or on the road reach the company's ArkAgent through BlackArk's staff relay on Cloudflare, with the same join code.
  - **The relay cannot read what it carries.** Each staff connection is TLS from the staff computer to the administrator's computer. The staff computer checks the administrator's certificate by the fingerprint in the join code, as on the office network. Passwords, chats and files never leave that connection.
  - **Who gets through the relay:**
    - only an ArkAgent with a valid BlackArk licence key or trial activation code can offer its office there, at most 10 offices per licence (an office is one company computer, not a person: any number of staff join it);
    - only a staff computer with that office's join code can reach it;
    - the join code names the relay only once the relay has accepted this computer's office;
    - "Make a new join code" starts a new office with new keys, so the old code stops working outside the office. Do this when someone leaves.
  - **What the relay keeps:** the customer id and scrambled forms of the office's keys, and only while remote staff is on. Switching it off deletes them.
  - **Limits:** 96 connections at once per office, at most 4 GB or 12 hours per connection, and a limit per internet address. BlackArk can cut a customer off at once.
  - On the office network, staff computers still connect directly; the relay is used only when the administrator's computer cannot be found on the network.
  - With only remote staff switched on, the administrator's computer answers on its own loopback alone, for the relay. It no longer answers on the office network.
  - **Needs BlackArk's staff relay deployed** (`infra/staff-relay`, Workers Paid). Until then the switch says the relay cannot be reached, and the office network works as before.
- **Security follow-ups from the reviews of v0.1.54 and v0.1.55.**
  - **Suspended or removed staff are cut off within 10 seconds** on every connection they still hold, live conversations and updates included. Before, a live conversation could keep reconnecting for up to 24 hours.
  - **Linux:** when the desktop cannot confirm that its containers reach this computer, and so listens on every network interface, it answers only the containers' own calls from other computers. Sign-in, set-up and the app are answered only on this computer.
  - **A sub-profile's first password,** which the administrator chose, works only to see who they are, accept the terms, finish onboarding and choose their own. Changing a password signs out every other session of that person.
  - **Staff cannot point a model at the administrator's computer or the office network,** whether by its address or by a name for it. A name that does not resolve is refused too.
  - **A staff computer's join code** is stored readable by its own user only.
  - **The audit trail records team and office changes:** the administrator made, sub-profiles added or removed or given other employees, password changes, the paid count asked, and the office network, remote staff and join code changed.
  - **blackark.uk:** only the ArkAgent the sub-profiles were bought on can change how many are paid. At most 5 more can be added at a time and 20 changes made a day, and requests are limited per internet address too.
  - **The support board marks mail from an address it does not know for that customer,** and no longer believes a `[customer:…]` tag from it.
  - **Smaller fixes:**
    - set-up is closed where password sign-in has no set-up secret;
    - the app's own web server checks the Host on the desktop;
    - the set-up secret reaches only the server;
    - a server error is no longer counted as a wrong password;
    - a second click while a sign-in is still checked is told to wait;
    - only the administrator asks BlackArk again about 24/7 support;
    - a sub-profile's own data download leaves out the company's billing.
  - **Privacy notice:**
    - payments are with Stripe (not Paddle);
    - it covers 24/7 Priority Support orders and remote staff through Cloudflare, how long the board keeps team lists and orders, and the weekly summary's cleanup of conversations.

## 0.1.55

- **Security fixes from the review of v0.1.54 (25 Nov, #149).** v0.1.54 is not offered to customers; this release replaces it.
  - **Only the install's own window can make the administrator.** An updated install waiting for its administrator could be claimed first by another program or a malicious web page. The desktop now gives its own window a secret that set-up requires, the database holds exactly one administrator, and the office network never opens before one exists.
  - **Web pages can no longer reach this computer's ArkAgent by renaming themselves (DNS rebinding).** The server, the office listener and the staff relay answer only requests that name this computer.
  - **Wrong passwords are limited.** Five for one account within 15 minutes lock it for 15 minutes. Attempts for one account are checked one at a time, so sending many at once gains nothing. The office network is counted apart from this computer, by the connection a request arrived on, so wrong passwords sent over the office network do not lock the administrator out of their own computer. Each one is written to the audit trail.
  - **Staff computers check the company's certificate on every connection.** Before, any certificate a system trusts was accepted, so someone on the network could have read passwords and chats.
  - **An unpaid, suspended or removed sub-profile gets no new session.** The chat runtime and routines refuse it too, an employee's live screen already open is closed within 10 seconds, and removing one deletes its password. Only the administrator can ask BlackArk for the paid count. Not yet cut at once: a live conversation connection can keep reconnecting for up to 24 hours with the pass it already holds, and other open connections last until they are next re-made. Cutting them at once comes in a follow-up.
  - **Known gap, follow-up:** on Linux, if the desktop cannot find the container network, ArkAgent listens on every network interface over plain HTTP instead of only this computer. Wrong passwords sent that way count as this computer's. To be closed in the next release.

## 0.1.54

- **Sign in per person, and staff sub-profiles (Amgad, 24 Nov, #149).**
  - **The desktop asks who you are:** email and password on every install. The first person on a fresh install makes the administrator's account. An install that had one person keeps that person's digital employees and chats.
  - **Settings → Team (administrator only):** add a sub-profile with a name, an email and a first password, which the person replaces at first sign-in.
  - **Billing:** €15 a month excl. VAT per sub-profile, on top of Ark Team (Stripe lookup key `arkagent_subprofile_monthly_eur`, quantity, prorated). Nothing is billed until the first sub-profile, a sub-profile works only once paid, a failed payment suspends it, and removing one lowers the quantity.
  - **Digital employees:** the administrator ticks each one per sub-profile. One employee belongs to at most one sub-profile, enforced by the database; moving one asks first, naming who loses it. The administrator keeps every employee, and only the administrator adds employees, so the 5/10/20 limit counts the whole company.
  - **Sub-profiles cannot** buy, change or cancel a plan, open billing, see the 24/7 support buy link, manage people, or use this computer's browser or folders.
  - **The Control Board** shows each customer's people and sub-profile purchases.
- **The office network (option A):** Settings → Team → "Let my staff sign in from this office network".
  - Off until switched on. When on, the administrator's computer answers on the office network over HTTPS only, on port 52443, with a certificate it makes for itself.
  - Staff computers choose "Join my company's ArkAgent" in setup and paste the join code. The code names that certificate's fingerprint, so a staff computer trusts no other. Nothing is installed or kept on a staff computer beyond the relay.
  - Staff outside the office (BlackArk's relay) come in a later version.

## 0.1.53

- **Weekly summary, then chat cleanup (Amgad, 24 Nov, #149).**
  - On by default for every new digital employee. Employees made before this version keep their full chat until the person switches it on.
  - **The weekly run:** once a week, Sunday 02:00 to 05:59 in the person's own time zone, the employee's model writes a summary file of its one-to-one conversations that week, merged with last week's.
  - **Nothing is lost on failure:** the summary is saved first, and only then are those conversations deleted. If the summary fails, nothing is deleted.
  - **What is never touched:** group conversations, and conversations active in the last hour.
  - **Every request starts from the summary.** It works the same with a model on this computer and one with an API key.
  - **The switch:** the employee's Memories page has it, and shows the summary. Switching it off first shows "deactivating this function will affect the usage of your LLM model."
  - **What it saves:** `docs/reports/weekly-summary-llm-usage.md`.
- **24/7 Priority Support, ordered in the app (Amgad, 24 Nov, #149).**
  - Settings → Help & support has "24/7 Priority Support", for any activated customer:
    - BlackArk's scope in its own words (Greek first, English below);
    - "€100 / month, excl. VAT";
    - an Order button that opens BlackArk's checkout (Stripe, the price found by lookup key `arkagent_support_247_monthly_eur`).
  - It shows as active once Stripe confirms the payment, and as not active after a failed renewal or a cancellation.
  - **On the Control Board,** each purchase is a case with the customer, name, company, email, licence, Stripe subscription, start date and status. Renewals, failed renewals and cancellation update the same case.
  - While the customer's 24/7 support is active, their cases carry a 24/7 tag, and a new one opens urgent, due within 1 hour around the clock.
  - blackark.uk keeps only the plan (no name or email); those go to the board.
- **Control Board: reply emails say From General@ (Amgad, 24 Nov).** support@ is not a sending address; the email now names General@, the mailbox that sends it (Exchange already delivered it so), and Reply-To stays support@, so the customer's answer still comes back to the case. Board only: takes effect at the next board deploy.
- **Control Board: a reply sent twice goes once.** The live test on 24 Nov kept and emailed one reply twice, 3 seconds apart (a double click or a slow page). The same words from the same person on the same case within 2 minutes are now one reply. A new table, `case_reply_claims`: run the schema again before the deploy.
- **Control Board: answers to support@ reach their case (live test, 24 Nov).** For mail to the support@ alias, Exchange lists General@ in Graph's recipients and keeps support@ only in the raw `To:` header, so the board dropped the customer's answer. It now reads the raw To and Cc headers too. It also no longer skips mail already opened in Outlook: it reads the last 14 days, read or not, and takes each Message-ID once.

## 0.1.52

- **Replies to the customer from the Control Board (Gap 3, Amgad 23 Nov, #149).**
  - On a case, staff write the reply: Greek and its English copy for a Greek case, English only otherwise.
  - **In the app,** Help & support shows BlackArk's replies under each request, fetched through blackark.uk's new `checkin/support/replies/` with the same proof as the request.
  - **By email,** when the case has an address: from General@ through Microsoft Graph, From and Reply-To support@, in BlackArk's HTML look with a plain-text part, and `[Case #N]` in the subject so the answer threads back.
  - Email replies stay off until the Graph app has `Mail.Send` and `REPLY_EMAIL` is `on`.
  - Every reply is kept as sent, written into the case notes, and logged in the audit log without its text.
- **Help & support before activation (Amgad, 23 Nov, #149).** The Activate screen now has "Need help? Write to BlackArk", so somebody stuck before entering a trial code or licence key can still ask. With nothing yet to prove whose computer it is, the request goes as customer "unverified" with the computer's random id, and the person may add an email address for the answer; they see exactly what will be sent first, as before. blackark.uk's `checkin/support/` takes these without proof but limits them to 3 a day per computer and 3 a day per internet address (kept only as a keyed hash, for 24 hours); activated computers keep their 10 a day. The Control Board opens the case with customer "unverified" and shows its plan as "none", with "UNVERIFIED" and the contact address at the top of its first note, and takes at most 50 such cases a day in all. Upload `checkin/support/index.php` with the app release; deploy the board before or with it. The privacy notice's Help & support row says so (wording for Amgad's yes).
- **Control Board: support mail through Microsoft Graph, not IMAP (Amgad, 23 Nov, #149).** The board reads General@blackark.uk as an Entra app (`MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` as Worker secrets; application permission `Mail.ReadWrite`, limited to General@ by an Exchange ApplicationAccessPolicy). As before, it takes only unread mail whose To or Cc is support@, opens a case or adds the reply to its case, and marks only that message read. It now looks at the last 14 days of unread mail, newest first. `MAIL_IMAP_HOST`, `MAIL_IMAP_PORT` and the `MAIL_PASSWORD` secret are gone: delete `MAIL_PASSWORD` from the Worker after the deploy (`wrangler secret delete MAIL_PASSWORD`). Setup steps: infra/control-board/README.md, "Setting up the Graph app".
- **blackark.uk: the low-balance phone email in BlackArk's look (Amgad, 23 Nov).** The same approved words, now also as HTML: the company's tile and name, blackark.uk's dark colours, the country language first and the English copy below it, the top-up address as a link. The plain-text version is still in the email for mail apps that prefer it. The email stays off until Amgad switches it on.
- **The app opens in blackark.uk's dark from the first screen (Amgad, 23 Nov).** The app was already dark unless the person chose light; the installed app's splash, title bar and the browser bar were still light (`#fafafa`, `#1a1918`). They are now blackark.uk's paper, `#070504`.

## 0.1.51

- **Ark Private Server (#149).** Settings → Models has a new card for administrators: BlackArk's five private server tiers (Small €9.50, Medium €23.50, Large €42.00 a month; GPU Entry €357.00 and GPU High €1,665.00 a month plus a one-time activation), each with its storage, the model it suits and its price, excluding VAT. "Choose" opens BlackArk's buy page, a Stripe Checkout in the BlackArk look, with prices found by their Stripe lookup keys and checked against what was shown. After payment the order shows as being set up by BlackArk; once BlackArk attaches the server, "Use this server" makes it the person's default model, its key kept encrypted with their other model keys and never sent to the browser.
- **One BlackArk look on blackark.uk's customer pages (Amgad, 19 Nov).** The Ark Team tier page, the phone top-up thank-you, the refusals and the licence key page now use blackark.uk's colours, Geist and Geist Mono, and the company's tile and favicons, served from `checkin/brand/` with nothing from another site. The app's dark theme now uses blackark.uk's exact paper, raised paper, card and slate values.

## 0.1.50

- **Legal Helper: a no-hire or non-solicit clause is Red however the triage is written (DT Lab, #109).** v0.1.49 forced only a table row whose first cell named the clause, and DT Lab still saw Yellow for a 3-year no-hire (English) and a 2-year non-solicit (Greek). The server now finds the clause by its name in any cell before the colour, by its text (hiring plus the other side's staff) anywhere in the row, and in a triage written as a list or under headings. Because it is the server, every Legal Helper gets it, including those hired with role version 1, with no reinstall.
- **Every digital employee: who it works for (DT Lab, #109).** Asked which company it works for, an employee names only the company in its instructions, or with none, this business's Ark Team from BlackArk. It never names the model it runs on or its maker, does not call itself an AI model or chatbot, still says plainly it is not a person when sincerely asked, and answers in the question's language. Added at read time, so existing employees get it too.
- **blackark.uk `checkin/renew/`: a request with no install id is 403, as the notes say, not 400.** A body that is not a request at all is still 400.
- **Phone line: BlackArk's Cloudflare relay by default (v0.1.50).** Settings → Phone line fills in `https://blackark-phone.blackark.workers.dev` as the relay address for a new line, and the prepaid balance always offers "Add 5 hours" (BlackArk's Stripe page), not only once it runs low. Calls are answered once Twilio is set on the relay; until then the line connects and shows its balance.
- **Desktop: no trial- or customer-specific screens (v0.1.50).** The setup window's "Import trial profile" button, the trial file picker on the Activate screen and the "Import trial profile" row in Settings → Plan are gone, and Settings → Plan no longer names the trial's customer. BlackArk staff load a signed profile in the setup session by putting the `.arktrial` file in `<app config dir>/import/` before opening the app; it is checked exactly as before, moved to `imported/` or `refused/`, and every attempt is written to `import/import.log` (docs/trials/README.md). A refused file is never shown to the customer. Typing a trial code or licence key is unchanged.

## 0.1.49

### Activation reaches the app after payment (#109, v0.1.49)

- **Desktop: paying unlocks ArkAgent by itself.** An install on a trial, or waiting on the Activate screen, now asks blackark.uk for its licence key on start-up and every five minutes, and every 20 seconds for 30 minutes after "Buy a licence" is pressed. When the key is there, it is applied exactly as a typed key would be, without a restart, and the app says "Payment received: ArkAgent is activated." (in Greek when chosen). Sent: the customer id, the install's random id, the version, and BlackArk's own signed trial file, activation code or licence key as proof. Nothing else.
- **Desktop: "Buy a licence"** on the Activate screen and on Settings, then Plan, opens BlackArk's existing buy page for this install's customer in your browser (with the phone add-on when the trial has it). Shown only while activation is required and nothing is paid.
- An install that has neither a trial file nor a code (a fresh install on the Activate screen) still needs its code typed once: there is nothing yet to say whose install it is.

- **blackark.uk: a licence key goes only to the install itself.** `checkin/renew/` used to hand the current key to anyone who sent a customer id. It now needs the install's proof, checked as Help & support checks it: its BlackArk-signed trial profile, or its signed activation code or licence key, made for that customer. An install from v0.1.44 to v0.1.48, which sends only its key's number, is still answered when that number belongs to a key issued to the same customer. Anything else is refused (403). One install may ask at most 150 times an hour (429).

### The phone add-on, tested end to end (#109, v0.1.49)

- **One test runs the whole add-on on one machine:** the real phone relay, the real blackark.uk buy page, Stripe webhook and phone balance, and this install's phone line. Twilio and Stripe are stand-ins. It covers: buying credits EUR 23.40; a call is answered and charged per part; the balance falls in the app; the last hour is shown; at zero the next call hears busy; topping up restores it.
- **Phone relay: a top-up now reaches the app by itself.** Before, after a top-up the app kept saying the balance was used up and calls were not answered, until a call had been charged. The relay now tells the install the balance with every incoming call. While a connected install is in its last hour or used up, it also asks blackark.uk again every five minutes. A relay update (the relay is deployed separately from the app).

### Desktop: Save As (#109, v0.1.49)

- **A real Save As dialog for files ArkAgent makes** (Propose a change's file, for one). It suggests the file's name in your Downloads folder; you choose where; Cancel saves nothing. After saving, the same box with the full path and "Show in folder". Other downloads (a file from the server, such as an export) still go straight to Downloads with that box.
- **The permission behind it is one command and one place:** the ArkAgent window may ask the desktop to show Save As and write the text it was given to the file the person picked, only while it shows the app from its own address on this computer (`http://127.0.0.1:<port>`). No other page, port or window can, and nothing else changes for the desktop's other commands.

### Ark Team tiers, the agent limit, and phone usage in Stripe (v0.1.49)

- **Ark Team comes in three tiers, per person a month (before tax):** 5 digital employees for €100, 10 for €140, 20 for €200. The customer can switch tiers in Stripe's billing portal. ArkAgent (€50) and Ark Team Enterprise are unchanged, and so is how many employees may work at the same moment.
- **The limit is for the whole computer:** the tier's number times the people (seats) on the subscription. For example, 3 people on the 10 tier may have 30 digital employees. A licence key now carries its tier, signed. A key from before this release counts as 5 per person. A trial allows as many employees as its signed profile sets up, or 5 when it sets up none.
- **At the limit, no new digital employee is made:** not from the New form, an approved proposal from a colleague, Duplicate, or a marketplace hire. The refusal is recorded in the audit log (`agent.limit_refused`), and a sentence in Greek or English says how to move up a tier or add a person.
- **The app says it before anybody presses:** at the limit, the add buttons (New, Duplicate, a proposed employee, marketplace Install) are off and show the same sentence. Settings, then Plan, shows Ark Team's three tiers and, on a licensed computer, "Digital employees on this computer: 12 of 30."
- **blackark.uk (uploaded separately):** each Stripe price in the table names its tier (`max_agents`), and the key is signed with it. A tier switch or a seat change in the billing portal (`customer.subscription.updated`) signs a new key at once, and the renewal address hands it out. A failed payment (`invoice.payment_failed`) stops new keys until the next paid invoice. The buy page asks for the tier first (5, 10 or 20, per person, in Greek and English) and no longer offers the old single price. COO must enable two more webhook events; see `infra/blackark-checkin/README.md`.
- **Phone usage shows in Stripe (blackark.uk):** each booked part of a call (incoming, landline, mobile) is sent to Stripe's meter as whole minutes, once per call and part. This is for the customer to see their usage only. Billing stays the prepaid 5-hour blocks. A missing key or customer, or Stripe being down, never affects the call or the balance: the event waits and is sent later. COO adds a second restricted key, `stripe_meter_key`.
- **Nothing that exists is touched.** An install already above its limit, after a downgrade or a removed seat, keeps every employee, and every one keeps working. It just cannot add another.

### DT Lab's findings on v0.1.48 (#109)

- **Legal Helper: the disclaimer is added by the server.** Every Legal Helper answer now opens and closes with exactly "Draft for review by a qualified lawyer. Not legal advice." (in Greek, «Προσχέδιο για έλεγχο από αρμόδιο δικηγόρο. Δεν αποτελεί νομική συμβουλή.» when the answer is in Greek). A version the model wrote itself is taken out, so the line appears once at each end. A Legal Helper's messages now appear whole rather than word by word.
- **Legal Helper: an NDA triage has one definite rating.** A no-hire or non-solicit clause is always Red, and every triage ends with exactly one overall rating (Green, Yellow or Red), the worst colour in its table. The server checks this after the model answers; the NDA triage skill says the same (role version 2, for new installs).
- **Desktop: a download says where it went.** "Download" in the ArkAgent window (Propose a change's file, for one) no longer saves silently into the app's own folder. The file goes to your Downloads folder, under a new name if one is already there, and a box shows the full path with a "Show in folder" button.
- **Desktop: the download of local software shows its progress.** On the first start after an update, the "Local software" step now says how many images are done ("Downloading local software (2 of 7 done).") as each one starts and finishes, with the bytes downloaded where the engine reports them. Before, the count was only sent together with a byte counter, so an engine that reports none (DT Lab, Windows) showed nothing moving for the whole download.
- **No "at Internal".** A digital employee added on an account with no company name no longer says it works "at Internal", for every role. Employees already added that way are read without it.

## 0.1.48

### `ark-eval` uses OpenRouter's free tier (#116)

- **The default provider** is now OpenRouter's free tier: BlackArk's key "ArkAgent-116", since Groq's signup was blocked. Groq and Cerebras remain as alternatives.
- **Refused models:** Anthropic and DeepSeek models, which OpenRouter could otherwise route to.
- **The key** still comes only from `ARK_EVAL_API_KEY` or the hidden prompt, on Amgad's computer.

### A trial employee's instruction comes from BlackArk; "Propose a change" asks for a new one (#116)

- **Read-only on a trial install.** For every digital employee from the signed trial profile, the role and standing instruction are shown in its General page but cannot be edited. The server refuses the change too, from the edit screen and from a colleague's approved request, with a sentence saying why (in Greek when chosen).
  - **Still editable:** its name, title, picture, visibility and where it runs.
  - **Not affected:** employees the customer made themselves, installs without a trial profile, and a trial converted to paid (by an unlock code or a paid licence key).
- **Propose a change** (administrators): next to the read-only instruction. It shows the current text, an editable copy and a short "why", and downloads a small JSON file (or copies it) to send to BlackArk. The file holds only the employee's profile key and name, the current and proposed text, the reason, the date and the app version: no conversations, mail or files. Nothing on the computer changes.
- **A newer signed profile applies the change.** When BlackArk has tested a proposal and signs a new profile with it, importing that profile writes the new role and instruction onto the employees already set up. Their names and pictures stay as the customer set them.
- For BlackArk: the file format is `shared/instruction-proposal.ts` (version 1), for `ark-eval run --proposed <file>`.

### A Legal Helper, and new Sales and Accounting skills (#127)

- **Legal Helper, a new role in the marketplace (18 roles now).** It is optional: nothing is added to anyone's team until a person adds it.
  - **Contract playbook:** the business writes down its own positions for NDAs and contracts once. It starts blank or from an EU, Greek or UK starter; there are no US defaults. Each starter position says "to confirm with your lawyer" until the lawyer has confirmed it.
  - **NDA triage:** an incoming NDA is marked green, yellow or red against the playbook, with the points to ask the lawyer.
  - **Contract review:** a plain summary, then each clause against the playbook, with suggested wording for the lawyer to check.
  - **Not a lawyer:** it gives no legal advice, says so, and starts and ends every output with "Draft for review by a qualified lawyer. Not legal advice." It never signs, sends or agrees anything.
- **Sales gets five skills for the day and the deal:** Call prep, Call summary, Deal review, Stakeholder map and Forecast narrative. They draft and propose. CRM changes come back as a list for you to apply; the employee never writes to the CRM itself.
- **Accounting gets three skills for the month-end close:** Close sequence (the close in order, with who waits for what), Unmatched items by age, and Month-on-month changes. They work from the statements and exports you upload, and list tax questions for your accountant instead of answering them.
- **Who gets the new skills:** a Sales or Accounting employee added from this release on. One added earlier keeps the skills it has; nothing on an existing install changes by itself, trial installs included. A trial profile imported later whose employee is `basedOn` `sales` or `accounting` does bring the new skills.
- **In Greek:** the new role's name, summary, description and role, and every new skill's name and summary.
- **Source:** adapted from Anthropic's knowledge-work-plugins, Apache-2.0. The licence and what was changed are in `server/src/marketplace/LICENSE-knowledge-work-plugins.txt`.

### Test cases for trial employees, and scoring an instruction change before it is signed (#116)

- **Test cases in the trial profile.** Each employee can have 5 to 8 made-up questions, each with what a good answer must do and must never do. Optional plain-code rules cover prices, AMKA numbers, calling itself an AI or a bot, and tools. `sign-profile` refuses a malformed case with a sentence naming it. The profile also gains `notes`.
- **`bun scripts/ark-eval.ts run`**, on BlackArk's computer with the free Groq key (or Cerebras):
  - **Scoring:** it scores the current and a proposed standing instruction, case by case, with a judge model and the rule checks.
  - **Blocking:** a change that scores lower or adds a rule failure is blocked unless a written reason is given. The reason goes into the report and into the new unsigned draft's notes.
  - **Signing:** stays the manual `sign-profile` step.
- **`bun scripts/ark-eval.ts tune`** (needs Amgad's yes for the proposer): a proposer model suggests better instructions. Only one that scores higher is shown, and a person approves each one before it is written as a proposed-change file.
- **What is sent:** the key comes only from `ARK_EVAL_API_KEY` or a hidden prompt. Only the made-up questions and our own instruction text are sent. Nothing changes on a customer's computer. See `docs/trials/README.md`.

### Fixed

- **Desktop, local model:** another program that happened to take the model's port while it was starting no longer counts as the model being up. The app now waits until the program it started answers to the key it was given. Before, the bots could be handed an address that was not their model.

- **Conversations opened while a run had just finished:** the "nothing is running" signal could reach the browser before the signal that the history was fully loaded. The browser could then treat a conversation as idle before its history had finished arriving. The two now always arrive in that order.

## 0.1.47

### Prepaid phone balance (#109, MD 17 Nov)

- **Buying:**
  - The phone add-on now comes with 5 prepaid hours.
  - One page on blackark.uk opens a single Stripe checkout with the plan, the add-on and the first 5 hours, so every price is shown before paying.
  - The customer can choose automatic top-up there. It is off by default.
- **The balance is kept as money:**
  - A block is EUR 23.40 excl. VAT, which is 5 hours at the incoming rate.
  - Each call takes off its whole minutes at the rate of each part: incoming EUR 0.078, put through to a landline EUR 0.088, put through to a mobile EUR 0.139.
- **In the last hour:** Settings → Phone line shows the balance and an **Add 5 hours** button.
- **The last-hour email:** once switched on, one email (the text Amgad approved), in the customer's country language first with the English copy below. GCC countries get English only.
- **The balance never goes below zero:**
  - A call that cannot pay its first minute is not answered.
  - A call that cannot pay its next minute hears one sentence and ends before that minute starts.
  - If blackark.uk cannot be reached:
    - One call per customer is answered on the last balance known, then callers hear busy until it answers again.
    - BlackArk gets one internal alert email.
    - That call's cost beyond what is booked is BlackArk's.
- **Not billed:** lines with no customer, such as demo and trial lines, work as before.

## 0.1.46

### Paid licence keys from the payment pages are accepted (#109, MD 17 Nov)

- This release trusts BlackArk's licence signing key, so a licence key the blackark.uk Stripe pages issue after payment activates the app. Its private half is only on BlackArk's signing computer and in the payment pages' config.
- Licence keys signed earlier with the trial key keep working for now.

## 0.1.45

### Skroutz orders stay with the customer; Pylon exports load by themselves (#109, MD 16–17 Nov)

- **No Skroutz order inbox at BlackArk.**
  - **Amgad's decision (16 Nov):** Skroutz works only through the customer's own access, from their PC, and no order data passes through BlackArk.
  - **Removed:** the inbox fields and the `new_orders` tool are gone from the app. The inbox pages are gone from the blackark.uk package.
  - **New orders now:** an employee with both the Mailbox and Skroutz finds them from Skroutz's new-order emails, then reads each by its code. A Routine every few minutes keeps this close to live.
- **Watched folder for exports.** On the desktop app, exports saved into `ArkAgent/data/in` load as business data files within a minute, for example from Pylon. Each is named after its file, so `stock.xlsx` becomes `stock`, and a newer export replaces the older one. Settings shows the folder.

## 0.1.44

### ELTA Courier, competitor prices, and FFmpeg in the Windows installer (#109, MD 17 Nov)

- **ELTA Courier tracking**, in **Settings → Connect your Data → Shop and delivery**:
  - **Reads:** a shipment's status, tracking events and delivery, by voucher number or by the shop's own reference.
  - **Needs:** the customer's ELTA web-service login (customer code, user code, password), from ELTA Courier.
  - **What to know:** ELTA's service uses plain http, and it gives no cash-on-delivery figures. It is checked for real once a customer's login exists.
- **Competitor prices:**
  - **The watch list:** a business data file named `price-watch`, with one row per product: name, SKU, own price, and its Skroutz and BestPrice page addresses.
  - **How it runs:** on the schedule the customer chooses (a Routine), the employee opens each page in its browser, one at a time, at a person's pace. It records the shops and prices exactly as shown, and reports the cheapest against our own price.
  - **What it never does:** get past a CAPTCHA or a block, or change a price. A price change goes through WooCommerce, on an approval card.
- **Video editing on Windows works with nothing else to install.** The installer now ships FFmpeg 8.1.3: an LGPL build, pinned by its SHA-256, with its licence and source note beside it.
- **The trial setup file** can give an employee `elta` and `price-watch` too.

## 0.1.43

### Shop and delivery connectors: Skroutz, WooCommerce, BOX NOW (#109, MD 16 Nov)

**For every install, in Settings → Connect your Data → Shop and delivery.** Each customer's own account is typed in at the setup session. The login is tried first and kept only if it works, encrypted, on that computer. Secrets are never shown again.

- **Skroutz:**
  - **Reads:** Smart Cart orders, their state, items, delivery area, and the Skroutz Last Mile or courier tracking codes.
  - **On an approval card:** accepting an order (with a pickup place and window from the order's own options), rejecting it with a written reason, and marking it ready for pickup.
  - **New orders:** these come from the **order inbox** on blackark.uk. Skroutz announces orders only by webhook to a public address, so BlackArk's receiver holds each one until this computer collects it, then deletes it. Nothing is kept longer than 7 days.
  - **Without the inbox:** an employee reads any order it is given the code of.
- **WooCommerce:**
  - **Reads:** orders, products, SKUs, prices and stock.
  - **On an approval card:** stock and price changes.
- **BOX NOW:**
  - **Reads only:** parcels, their latest tracking events, and the cash-on-delivery money state (pending, paid by the customer, or transferred to the shop), with totals.
  - **Needs:** BOX NOW's partner API address, client id and secret.
- **Business data files:** exports such as Pylon's items, stock, sales and customer lists, uploaded as CSV or XLSX under a short name. Employees find rows in them, exactly as written.
- **The trial setup file:** can now give an employee any of these, with `connectors: ["skroutz", "woocommerce", "boxnow", "business-files"]`.

## 0.1.42

### Activation: a trial activation code or a paid licence key (#109, MD 16 Nov)

- **What changes:** on the desktop app, ArkAgent opens only when this computer has one of:
  - a **trial activation code**;
  - a **paid licence key**;
  - the **trial setup file** (`.arktrial`) imported in the trial setup session.

  Without one of them, the **Activate ArkAgent** screen is the only screen, and nothing runs.
- **Upgrading:** an install that already has a trial setup file keeps working with nothing to enter. Any other install asks for a code or key after the upgrade. Nothing is deleted.
- **The one box:** the same field takes a trial activation code, a licence key, or an unlock code. All three start with `ARK1-`. They are also on **Settings → Plan → Activation**.
- **How each one is checked:**
  - **Trial activation code:** signed by BlackArk's trial key. It ends at a fixed moment, so entering it again after a reinstall does not restart the trial.
  - **Paid licence key:** signed by BlackArk's licence key. It is valid until the end of the paid period plus 7 days. The same key works again after a reinstall.
  - **Clock:** every end is compared with the later of the computer's clock and the latest time the install has seen, so turning the clock back changes nothing.
- **When it ends:** at the end of the trial, or when the licence passes its last valid day, the Activate screen comes back. Conversations, employees and settings are kept.
- **Renewal:** a licence key may name a renewal address. Once a day the app asks that address for the renewed key and takes it if it is signed by BlackArk. Only these are sent:
  - the customer id;
  - a random id for this computer;
  - the version;
  - the key's number.
- **The phone add-on** can be switched on in the code or key, as well as in the trial setup file.
- **Hosted deployments, developer machines and CI:** nothing changes. Only the desktop app turns the gate on.
- **For BlackArk:**
  - `bun scripts/ark-trial.ts sign-trial-code` makes trial activation codes.
  - `bun scripts/ark-trial.ts sign-license` makes paid licence keys.
  - Until a separate licence key exists, licence keys are signed with the trial key (`shared/license-public-key.ts`).

### "Open ArkAgent" instead of "Connection error" (#109, DT Lab item 3)

- **The problem:** on Linux with Docker Engine, the desktop app carries the employees' containers to the server. When the app was closed while the server kept running, those employees failed with only "Connection error", or kept thinking.
- **The fix:** the server now checks that connection before such an employee runs. If the connection is gone, the employee answers: «Το ArkAgent δεν είναι ανοιχτό… Ανοίξτε το ArkAgent σε αυτόν τον υπολογιστή και στείλτε ξανά το μήνυμά σας.»
- **Where it applies:** only on Linux with Docker Engine. Other machines need no such connection.

### No customer names in the app (#109, MD 16 Nov)

- **One general release for everyone.** The app, its examples, its tests and these notes name no customer.
- **Where customer content comes in:** customer details, data, price lists and the recommended employees are added only in the trial setup session on the customer's computer.

## 0.1.41

### Phone answering: the cost estimate before ordering (#109, MD 15–16 Nov)

- **Where:** on installs where the phone add-on is not switched on, **Settings → Connect your Data** shows **Phone answering (paid add-on)**.
- **The questions:** the country, chosen from all 27 EU and all 6 GCC countries; hours of incoming and outgoing calls a month; how much of a call the employee speaks; and the speech model.
- **The estimate, line by line, per month in EUR:**
  - a local number;
  - incoming minutes;
  - outgoing minutes, from landline to mobile rate, Twilio's *From EEA* rate in the EU. These are labelled "not in the current feature";
  - Twilio Media Streams;
  - speech on OpenAI Realtime, as a range;
  - **BlackArk's €20 a month, excluding VAT**.
- **Where the prices come from:** official list prices retrieved on 16 Nov 2026, converted at the ECB rate of 13 Nov 2026, 1 EUR = 1.1052 USD.
- **Missing prices:** a price a provider does not publish is shown as **not published**, and the total then reads **at least**. It is never counted as zero.
- **Request activation** writes a summary to copy and send to BlackArk. Nothing is sent or paid from the app. BlackArk switches the add-on on in the signed profile once it is paid for.

### Fixes from DT Lab's v0.1.40 test (16 Nov)

- **Video plans are checked before the approval card.**
  - A plan that cannot run goes back to the employee to correct, so nobody approves a render that then fails.
  - A Greek or spaced video name is accepted and written in Latin letters: «Δοκιμή DT» becomes `dokimi-dt`.
- **The render card reads as a sentence:** the sizes, each file and its seconds, the captions, and "saved in media/out; nothing is published". It no longer shows raw JSON.
- **The waiting message names the right place:** the employee now says the request waits on the card in this conversation, not "in Requests", when it does.
- **`find_price`** tells the employee to give a price exactly as written, and to say whether it includes VAT only when the list says so.
- **A Greek conversation stays Greek,** including the short sentences between tool calls.
- **Settings no longer lists Phone approval** on installs where that feature is off.

## 0.1.40

### Video editing on the business's own computer (#109)

- **What it does:** an employee marked `video` in the trial profile gets two tools.
  - **`list_media`** lists the footage, photos and audio the business put in `ArkAgent/media/in`.
  - **`render_video`** turns an edit plan into the final cut:
    - cuts and trims;
    - slow zoom on stills;
    - title and end cards;
    - captions and burned-in subtitles in Greek;
    - a music bed and voice-over, with loudness evened out;
    - one MP4 per size asked for (9:16, 1:1, 4:5, 16:9), written to `ArkAgent/media/out`.
- **Every render waits on an approval card** that shows the whole plan.
- **There is no publish tool.** A person watches the files and publishes them outside ArkAgent.
- **Limits:** at most 90 seconds and 30 pieces per video. Files only from `media/in`, also through links. One render at a time.
- **FFmpeg** is the one installed on the computer: `winget install Gyan.FFmpeg` on Windows, `brew install ffmpeg` on a Mac. **Settings → Connect your Data → Video editing** says whether it was found.
- **Desktop only:** video editing runs only in the desktop app.

### The business's price list (#109)

- **Settings → Connect your Data → Price list** (administrators): upload a **CSV or Excel (.xlsx)** file, up to 8 MB. Replace or remove it at any time.
- **Who uses it:** employees marked `priceList` in the trial profile get **`find_price`**. It returns the matching rows exactly as written, and finds «Ροζέ» whether or not it was typed with accents.
- **Until a list is uploaded,** the answer is «Οι τιμές δεν έχουν φορτωθεί ακόμη», and the employee says the prices are not loaded instead of guessing.

## 0.1.39

### Phone answering is a paid add-on, off unless BlackArk switches it on (MD, 15 Nov)

- Phone answering now runs only where the customer's **signed profile** names it:
  `"addons": ["phone"]`. BlackArk signs that in once the customer has paid for the add-on, in a
  trial or after it.
- **Without it:**
  - **Settings → Connect your Data → Phone line** is not shown;
  - the server refuses to save a phone line;
  - the install never connects to a relay;
  - a call that still reaches it goes straight to the fallback number.
- A phone line set up on v0.1.38 without the add-on stops answering.
- A profile naming an add-on that does not exist is refused, so a misspelling is never signed by
  accident.

## 0.1.38

### Your own mailbox over IMAP/SMTP (#109: for example Zoho Mail or cPanel hosting)

- **Settings → Connect your Data → Mailbox (IMAP/SMTP).**
  - You enter the incoming and outgoing server, the ports, the user name and the password. The
    password goes in a masked field.
  - The **Zoho Mail** and **cPanel hosting** buttons fill in the usual servers.
  - The login is tried against the mail server first. It is kept only if it works, **encrypted, on
    this computer**, and never shown again.
  - **Disconnect** removes it.
  - The password never crosses the network unencrypted: on any port but 993 the mail server must
    switch to TLS first, or the connection is refused.
  - With Zoho's two-step sign-in, use an app password and switch IMAP on in Zoho's settings.
- **What a digital employee can do with it:**
  - list folders, list and search messages, read one, save a draft, and send;
  - **every email it wants to send, and every draft it wants to save, waits on an approval
    card.**
- **What it cannot do:**
  - There are no tools to forward, delete, move, flag or mark mail as read, so an instruction
    inside an email cannot make an employee do any of that.
  - Reading leaves a message unread.
  - A message's text reaches the employee marked as the sender's words, not instructions.
  - Attachments are named but not opened (attachments come later).
- **Trial profiles can now say which employees get the mailbox** (`mail` on a roster entry):
  - `folders` limits an employee to its own folders;
  - `from` gives it its own sending address;
  - `mailBlockAmka` refuses any outgoing email with an 11-digit, AMKA-shaped number.
  - An install already on v0.1.37 grants the mailbox to its mail employees on its first start of
    v0.1.38.
- Three open-source libraries were added for this, on Amgad's yes: imapflow, mailparser and
  nodemailer (all MIT).

### The business's own phone line (#109)

- **Settings → Connect your Data → Phone line** (administrators).
  - You enter BlackArk's relay address and the line token BlackArk issued.
  - You also enter the business's own speech key (OpenAI Realtime).
  - Both go in masked fields and are stored **encrypted on this computer**. Neither is shown again.
  - You choose which digital employee answers, its greeting, and the opening hours.
- **How a call reaches it:** the business's line forwards to a Twilio number. BlackArk's relay passes the call to this computer, which keeps one outgoing connection to the relay, so nothing is opened on the router.
- **On a call, the employee:**
  - greets the caller;
  - answers within its standing instruction;
  - takes **callbacks**;
  - **puts the caller through** to the fallback number BlackArk set for the line.
  - If asked, it says it is the business's digital employee and offers a person.
  - It never calls itself an AI or a bot.
  - Outside the hours, it says the business is closed and takes a callback.
- **What it cannot do:** it makes no calls. The number a hand-over rings is the relay's, never one the employee says.
- **If something fails:** if this computer or the speech service stops answering, the caller goes to the fallback number rather than to silence.
- **Nothing is recorded.** The **call log** keeps the time, the caller's number, how long it lasted, the outcome, a one-line summary and any callback, with **Mark as done**.
- **The AMKA guard** applies on the phone too, where the setup file switches it on. A callback note with an AMKA-shaped number is refused.
- `infra/phone-relay/`: the relay BlackArk runs on an EU server, set up with one `deploy.sh`.

### Model choices for the trial demos

- **Edge0 (edge0-infer)** in Settings → Models. It is a local server choice, and its card states
  what Edge0-145B needs: an NVIDIA GPU with CUDA 13 and 16–24 GB plus about 20 GB of memory, or an
  Apple Silicon Mac, and about 50 GB of disk. A 16 GB office PC cannot run it, and Gemma E4B stays
  the default.
- The **llama.cpp** card says that Qwen3.8-Flash-Next needs 64 GB of memory or more.
- **DeepSeek** with your own paid key. The note says conversations go to DeepSeek's servers.

### Trial check-in

- The daily check-in now carries the signed trial profile. BlackArk's receiver at blackark.uk
  checks it against BlackArk's key, so a check-in can be told apart from a forged one.

## 0.1.37

### Customer trials (#109)

A customer trial is now set by one signed file from BlackArk, and ArkAgent keeps to it on its own:
the employees it names, nothing more, until the end it names.

- **Trial profile.** A file named `<customer>.arktrial`. It holds the customer, a fixed first and last
  day, the plan, the digital employees to set up, whether making more is blocked, and the check-in
  address. BlackArk signs it (Ed25519) with `bun scripts/ark-trial.ts`. ArkAgent accepts only a file
  signed with the BlackArk key built into this release.
- **Where to import it.** Either the setup window (**Import trial profile**, top right under
  EN / ΕΛ, on every step; it is handed over when ArkAgent opens), or **Settings → Plan → Trial →
  Import trial profile → Choose file** (administrator). Importing the same file again changes
  nothing. A newer profile for the same customer replaces the old one. A profile for another
  customer is refused.
- **The roster is set up once.** Each employee is private to the person and has the profile's name,
  title, role description and standing instruction. An employee `basedOn` an official role gets that
  role's skills. The lead is the one the profile marks, or the first one. The deployment's own
  example employees are hidden. An employee the person deletes is not brought back.
- **No extra employees (createBlocked).** While the trial runs, creating an employee is refused on
  every path: Hire/Install from the marketplace, Create your own, Duplicate, an employee proposing one
  in a conversation, and unhiding a non-trial employee. The buttons are off, and the server refuses
  (403) with «Κατά τη δοκιμή δεν μπορείτε να δημιουργήσετε επιπλέον ψηφιακούς υπαλλήλους. Οι
  υπάλληλοι της δοκιμής έχουν ήδη οριστεί.» / "During the trial you cannot create extra digital
  employees. The trial employees are already set up." Routines, Requests and approvals work as
  before.
- **Plan.** The profile names it: **Ark Team** (`team`) lets up to 15 employees work at the same
  moment. An employee counts only while it is working.
- **The end (day 31).** From the profile's last moment on, no employee runs: replies, routines and
  hand-offs all stop. Conversations, settings and files are kept and readable. Settings → Plan says
  «Η δοκιμή 30 ημερών έληξε στις 2026-12-16. Οι συνομιλίες και οι ρυθμίσεις σας διατηρούνται. Για να
  συνεχίσετε, εισαγάγετε κωδικό ξεκλειδώματος στις Ρυθμίσεις, στο Πρόγραμμα.» The length is the
  profile's real length. Turning the computer's clock back does not reopen it: ArkAgent compares the
  end with the latest time it has seen. Reinstalling and importing the same file does not restart it,
  because the dates are in the file.
- **Unlock codes.** BlackArk makes them with `bun scripts/ark-trial.ts sign-code`. Each code is for
  one customer and works once. It is entered in **Settings → Plan → Trial → Unlock code**, and does
  one of three things: extend to a date, end now, or convert to paid (no end, no block).
- **Daily check-in.** At start and once a day, if the profile names an address, ArkAgent sends it the
  customer id, a random install id, the version, the trial status, the days left, the end date and
  the number of trial employees. Nothing about conversations, files, mail or people is sent. BlackArk's
  own server receives these with `ARK_TRIAL_RECEIVER=true` and lists them in **Admin → Trials**.
- **This release trusts BlackArk's trial key** (posted on #109, 14 Nov). A profile or code signed
  with any other key is refused. Nothing about a trial changes on any install that has no profile.

## 0.1.36

### The whole app in English or Greek (#108)

- **Settings → General → Language: English / Ελληνικά.** Choosing Greek redraws the whole app in
  Greek: every daily screen, the first-run screens (sign-in, terms, onboarding, setup), Settings and
  all of Admin, with the terms ψηφιακός υπάλληλος, Αιτήματα, Συνομιλία, Ρουτίνες and Δεξιότητες.
- **What the server says is Greek too**: error messages, refusals, Admin overview checks, the official
  digital employees in the marketplace, the built-in tools' descriptions, plan and model-provider
  descriptions. So are the installed package's digital employees, conversations and skills, the
  chat box's own labels, push notifications and the offline page. Dates and numbers are written the
  Greek way.
- **The setup window has its own EN / ΕΛ switch** on every step, starting from the computer's
  language. The app then opens in the language chosen there; after that it is changed in Settings.
  The engine's steps and problems and the tray and window menus follow it (the menus from the next
  start). The folder-access approval dialogs and the "use my browser" menu item are device control,
  and stay English until Amgad's separate yes on their translation.
- **The terms of service and the privacy notice stay in English** until legal counsel supplies the
  Greek. In Greek the page says so in Greek («Η ελληνική μετάφραση ετοιμάζεται από νομικό σύμβουλο.
  Μέχρι τότε ισχύει το αγγλικό κείμενο:») and shows the English text.
- **What a digital employee is told stays in English** (its instructions, tool descriptions as the
  model reads them, results handed back to it), so its behaviour does not change with the screen's
  language. It answers in the language it is written to.
- The EN/ΕΛ string sheet is `docs/i18n/en-el-strings.csv`, rebuilt with `bun scripts/i18n-sheet.ts`.
  A CI test fails when a screen writes English straight into the page or a text has no Greek.

### Fixes from the DT Lab Windows retest of v0.1.35 (#83)

- **A card still waiting in Requests keeps its buttons in the chat.** A card whose run had ended
  read "This request was not finished" even while Requests still showed it as pending. It now shows
  the request with Approve and Decline, which record the answer exactly as Requests does, and says
  the employee carries it out when asked again.
- **A group runs on the one you picked first, whatever their names.** The server sorted the members
  alphabetically, so the lead answered whenever its id came first. The "Leads" mark no longer runs
  past the dialog's edge.
- **Gmail and Outlook sign-in works where `localhost` is IPv6** (the server also listens on `::1`),
  "Connected on" moves to the day of a reconnect, and mail previews read "didn't", not
  "didn&#39;t".
- **Tool rows in a conversation are in the app's language** and name the product ("Gmail"), not its
  key ("google-gmail").

## 0.1.35

### Conversations

- **A group runs on the one you picked first** (DT Lab, v0.1.34). A new group answered from your
  primary employee instead of the first member you chose. Groups now keep the order you picked them
  in; the team channel still runs on its lead.
- **The chat follows a new reply** when you were reading the end of it: a colleague's answer handed
  back, or the next step after a card was approved, scrolls into view. If you scrolled up to read
  something earlier, it stays where you are.
- **No Stop button while a card waits for you.** The digital employee is waiting for your answer, so
  answering the card is the next step.
- **A card from an interrupted run says so** instead of sitting on "Preparing the request…" with no
  buttons: "This request was not finished… Ask again if it is still needed." (Greek too.)
- **Times in Requests follow the app's language**: «Ζητήθηκε χθες», not «Ζητήθηκε yesterday».
- **A conversation is no longer titled after an error.** A first answer that is a failure is left
  out of what the title is made from.

### Connected accounts

- **An expired Google sign-in reads as expired, not Connected.** The account page asks the vendor
  once when it opens; a sign-in that expired or was withdrawn shows "Connect again", the list shows
  "Connect", and a digital employee that tries it says to connect again in Settings.

### Plans

- **ArkAgent counts the 7-day trial itself, and day 8 is read-only.** A trial past its end stops
  digital employees (chat replies, routines and hand-offs) while conversations, requests, memories
  and settings stay readable; nothing is deleted. Choosing a plan starts them again. Settings → Plan
  shows the days left.
- **Starting new accounts on the trial is behind a switch**, `ARK_FREE_TRIAL_ENABLED=true`, off by
  default and for subscriptions mode only. No live Stripe or Paddle setting changes.
- **Sandbox test path:** with the sandbox payment provider, `/api/billing/sandbox/trial/start` and
  `/api/billing/sandbox/trial/end` walk through a trial and its day 8 without waiting a week.

### Desktop setup

- **Try again clears the last failure** instead of leaving the old "That did not finish" box on
  screen.
- **A damaged container image store says what to do**: a containerd snapshot error now says to
  restart Docker or Podman (or the computer) and try again, instead of "Something went wrong".

### Upgrading

- Two migrations run on start: `0068` (the order a channel's members were picked in) and `0069`
  (when a vendor refused a connection). Both add a column, and both are quick.

## 0.1.34

### Plans

- **The free trial is 7 days, not 30** (Amgad's company-wide rule, 12 Nov 2026). On day 8 an account
  still without a plan pauses read-only, its data kept. Customers offered a 30-day trial before 12 Nov
  2026 keep 30 days. Nothing in this release changes a live billing setting: when Stripe or Paddle go
  live, their trial period is set to 7 days (`FREE_TRIAL_DAYS`, with a note beside the `trialing`
  handling in both).
- **Published outside the customer demo:** nothing was released between 13:45 and 15:30 Athens on
  12 Nov.

### Conversations

- **Approve a held send in the chat itself** (DT Lab, v0.1.32). A Gmail send, or any other
  connector call or browser action held for approval, now shows in the conversation it was asked
  in, above the message box, with Approve and Decline, as well as in Requests. The "Needs you"
  count and the list update as soon as a reply ends, not at the next poll.
- **Mail, calendar and file results as cards.** Gmail, Outlook and Google Drive lists, and Outlook
  calendar events, are drawn as cards: mail with an unread dot, Summarise and Open; files with Use
  this file and Open; events with Join and Open. The digital employee reads the same results as
  before.
- **A model connection dropped before it answered is tried once more** (#73, the rare "socket
  connection closed"). Nothing had been answered, so the second try is the same request on a fresh
  connection; any other failure, and a second drop, are reported as before.
- **An approval or choice card ends the employee's message.** Its instructions now say to write
  everything before the card and nothing after it, so the reply no longer keeps going under a card
  that is waiting for you (#73).

- **Named groups.** New group, on the Digital Team page, starts a conversation you name ("Test
  Group 1") with the digital employees you pick. The first one picked leads and asks the others
  when the work is theirs, as in the team channel (DT Lab, #83).

### Desktop

- **A local model that is too slow here says so** (DT Lab, #83: Gemma 4 26B on a 4 GB graphics card
  wrote nothing in four and a half minutes). After it starts, the model is timed on a short answer.
  On a graphics card that is slow, the CPU build is tried too and the faster one kept; if it is
  still slow, setup says so and names the smaller model to choose instead.

- **The app in Greek, where you use it most.** Settings, then General, then Language: English or
  Ελληνικά, per device. The sidebar, the message box, requests, connector cards and New group are
  in Greek; the other screens follow (DT Lab, #83).
- **Approve by phone, off by default** (`PHONE_APPROVAL_ENABLED`). A request held for you can ring
  you: your PIN, then the request read out, then 1 to approve, 2 to decline, 3 to decide later in
  the app. Browser and computer actions and anything that moves money are never approved by phone.
  Each person sets a number, a PIN and which digital employees may ring, under Settings, then Phone
  approval. For now calls ring inside ArkAgent (a simulated phone); a real phone line comes once a
  provider is agreed.

### Plugins

- **MCP Apps, off by default** (`MCP_APPS_ENABLED`). A third-party MCP server's own screen for a
  tool's results is drawn in the chat, in a locked-down frame that cannot reach the network, this
  app, or any other conversation. Anything it asks to do is put to the conversation, so the digital
  employee does it and a change waits for your approval.
- **The Gmail page says which account is connected** ("Connected as …"). Google and Microsoft are
  asked once, at sign-in, which account consented. Accounts connected before this release show it
  after they are connected again.
- **The page notices when sign-in finishes** in the browser, without leaving and coming back.
- **When the browser cannot reach ArkAgent at the end of sign-in** (another computer or network),
  paste the address the browser ended on into the page and press Finish.
- The Gmail listing says it can send once you approve.

## 0.1.33

### Desktop

- **Updating on Windows no longer stops at `podman machine ssh … Connection refused`** (Amgad's
  PC, v0.1.32). After an update the engine answered before its machine's SSH service was up, and
  one refused connection ended the start. ArkAgent now waits about 15 seconds for it, restarts the
  machine once if it is still down, and only then stops, with a sentence that says to restart
  Windows and Podman's own words after it.

## 0.1.32

### Conversations

- **Mercury 3 no longer stops with "429 Rate limit reached: output token limit exceeded"**
  (DT Lab). ArkAgent asked Inception for no output limit, and its free tier allows 100,000 output
  tokens a minute, so a turn's few calls could use the minute up between them. Each call now asks
  for at most 8,192 tokens of output. A 429 is retried after the wait Inception asks for (at most
  20 seconds, twice). If Inception still refuses, the conversation says so plainly: wait a
  minute, or choose another model.

### Plugins

- **Gmail and Microsoft 365 can send an email, after you approve it** (DT Lab). A digital
  employee drafts the message; the approval card shows who it goes to, the subject and the text,
  and nothing is sent until you approve. Plain text, to and cc only. Microsoft keeps a copy in Sent
  Items.
  - **Connect again once:** an account connected before this release has no permission to send.
    Press Connect on Gmail or Microsoft 365 again, and the error message says so too.
  - Needs `gmail.send` on the Google project, and `Mail.Send` on the Microsoft app.

## 0.1.31

### Desktop

- **v0.1.30 again, with installers.** v0.1.30's desktop installers could not be built: GitHub's build
  machines stopped reaching Ubuntu's package servers for part of 11 Nov. The build now uses its
  own DNS servers. The app is the same as v0.1.30, including the built-in Google and Microsoft
  apps for Gmail, Drive and Microsoft 365.

## 0.1.30

### Plugins

- **Gmail, Google Drive and Microsoft 365 connect without registering an app of your own** on
  ArkAgent Desktop. The desktop build carries ArkAgent's own Google and Microsoft apps. An
  administrator adds the connector under Plugins, and each person presses Connect. A client an
  administrator registers still takes precedence. While Google has not yet verified the app, Gmail
  and Drive work only for the test users listed in its project, who reconnect every 7 days.
  Personal Microsoft accounts connect straight away; in a company, its IT administrator approves
  ArkAgent once until Microsoft has verified the publisher.

## 0.1.29

### Desktop

- **Connectors can be connected on a desktop install** (DT Lab, Gmail). The Plugins page said
  "This deployment has no public URL… Set OPENBOT_PUBLIC_URL", so no consent could finish.
  ArkAgent Desktop now gives its own server a loopback address. The page shows the redirect
  address to register with Google or Microsoft: `http://localhost:3001/api/plugins/oauth/callback`,
  or with your own server port. **Connect** opens the vendor's sign-in in your web browser, where
  Google allows it, and the connection shows up when you come back to ArkAgent.

## 0.1.28

### Conversations

- **An image sent to a model that cannot see images no longer breaks the chat** (DT Lab, Mercury
  3). It used to show a raw red `400 … Image inputs are not supported`, and every later message
  in that chat failed the same way. Now the model is told an image was attached that it cannot
  see, says so in its own words, and the conversation carries on. ArkAgent remembers the model,
  so the next message doesn't hit the refusal first.
- **Word (.docx), Excel (.xlsx) and PDF files can be attached**, up to 8 MB each.
  - The model reads a Word document's text, and each sheet's rows with their columns kept in place.
  - A PDF is read page by page, with the pages marked. A scanned PDF has no text to read, so the
    model says it is a scan; a password-protected PDF is named as locked. PDFs are read with unpdf
    (Mozilla's PDF.js, MIT).
  - An older .doc or .xls file is refused with a sentence saying to save it as .docx or .xlsx.
- **Conversation titles are plain words in the conversation's language.** A title or preview no
  longer shows `**` or `- ` marks, and a Greek conversation gets a Greek title.
- **Rename a conversation** from its menu in the sidebar: Rename…, then a name up to 60
  characters.

### Plugins

- **Gmail, read only.** Under Plugins and Connected accounts, each person can connect their own
  Gmail. A digital employee can then search it with Gmail's own search words (`from:`,
  `subject:`, `newer_than:7d`), list the inbox, and read a message: its headers, its text, and
  the names of its attachments. Nothing is sent, deleted, labelled or marked read.
  - **Setup:** an administrator needs a Google OAuth client with the Gmail API turned on. The same
    client Google Drive uses works. While Google's project is in Testing mode, only the test users
    it lists can connect, which suits a test mailbox.
  - It has been tested against recorded answers, not yet against a real mailbox, and the page
    says so.

### Coming next

- Named group conversations with a member picker.
- The interface in Greek. Today only answers and approval cards follow the conversation's
  language.
- A warning before a large local model is chosen for a computer with a small graphics card. For
  now, on a computer with a 4 GB card, choose Gemma 4 E4B or E2B in the desktop app's list of
  local models; Gemma 4 26B gave no reply there.
- An answer that keeps streaming after its approval card has appeared.

## 0.1.27

### Desktop

- **The message box no longer flickers on Windows** (Amgad, v0.1.26). Since 0.1.25 the window
  passed the keyboard to the page each time it was focused, and on Windows that made it lose and
  regain focus in a loop: the box's outline blinked several times a second and typing broke.
  Windows already does this hand-over itself, so ArkAgent now does it only on Linux, and never
  more than once a second.

## 0.1.26

### Conversations

- **Typing straight after Alt+Tab reaches the message box, first word included** (DT Lab).
  Coming back with Alt+Tab and typing at once lost the first word. A key typed while the
  caret is nowhere now moves it into the message box and lands there. Shortcuts, other fields,
  menus and open dialogs keep their keys, and a capital N on its way is a letter, not a new chat.
- **Approval cards speak the card's language.** A Greek card's reason box, status and default
  buttons are now in Greek, and long labels («Αποστολέας / παραλήπτης») wrap instead of being cut.

### Desktop

- **After an upgrade, ArkAgent updates its software and starts by itself.** It used to open as
  "ArkAgent is stopped" until you chose Update and start. If the download fails, it says why and
  leaves Update and start for you.

### Coming next

- An answer that keeps streaming after its approval card has appeared.
- The Requests count not always updating when a card arrives.
- A rare "socket connection closed" that works on a retry.
- A label on each answer naming the model that wrote it, per-employee controls, asking several
  colleagues in one message, Workflows and more connectors (as listed for 0.1.25).

## 0.1.25

### Conversations

- **Greek ω is drawn as ω again** (DT Lab). The app's typeface maps lowercase ω to its
  capital Ω, so every ω in Greek text, typed or answered, showed as Ω («τΩν», «όπΩς»). Greek
  is now drawn entirely in a typeface that has all of it, in the app and in the setup window.
- **Typing right after you come back to the window reaches the message box.** Restored from the
  taskbar, the first few characters used to go nowhere until the box was clicked. The caret now
  returns to the message box with the window, unless you were typing somewhere else or a dialog is
  open.

### Coming next

Not in this release, and being worked on:

- A label on each answer naming the model that wrote it.
- Per-employee controls: a token cap with a usage view, "ask me first" for long tasks, and routine
  results in a thread of their own.
- Asking several colleagues in one message. It is built and switched off until it has been tested.
- Workflows (a schedule, employee steps, an approval and a notification on one canvas), and more
  connectors: Teams, Outlook, OneDrive and SharePoint, Gmail, Calendar and Drive, and Notion.

## 0.1.24

### Conversations

- **Greek lists show one item per line** (DT Lab). When an answer wrote its bullets as `•`
  or `–` rather than as a markdown list, the whole list came out as one paragraph. Those lines are
  now drawn as a list, and so are several `•` items strung along one line.
- **No more capital letters in the middle of a Greek word.** A capital Greek letter between two
  lowercase ones («επιβεβαιΩθεί»), which some models write and Greek spelling never has, is shown
  in lowercase. Words in capitals, and code, are left as written.

### Desktop

- **Help → About ArkAgent** shows which version you have. It is also in the tray menu.
- **If the app ever closes unexpectedly, it leaves a note** in `.logs/desktop-crash.log` in your
  ArkAgent folder. Please send it with any report of the window disappearing.

## 0.1.23

### Conversations

- **A long table no longer freezes the window while it streams** (DT Lab). Every few
  characters of an answer redrew the whole answer, so a long table took longer and longer to draw:
  the window stopped responding, and when the answer was complete it still seemed to be streaming
  while the screen caught up. A streaming answer is now redrawn a few times a second, and the last
  of it shows as soon as it arrives.

## 0.1.22

### Models

- **The offline model can be your default again** (DT Lab, v0.1.21). The first model you added under
  Models became your default, and the only way back to ArkAgent's offline model was to remove it.
  The offline model's row now has **Make default** whenever another model is your default.

### Digital employees

- **A colleague asked for help answers the question instead of introducing itself** (DT Lab, v0.1.21).
  On the small offline model, Customer Support asked by Chief of Operations for three risks of a €310
  dinner without a receipt replied with a description of its own job. The request it receives now asks
  for the answer itself, with no greeting or introduction.

## 0.1.21

### Desktop

- **The Windows installer now includes Node 24.22.1 and its licence**, so the installer is about
  27 MB (was about 5 MB). Nothing extra is downloaded on your PC. macOS and Linux are unchanged.

### Models

- **Inception · Mercury 3 is a named choice** under Models, with your own Inception key: a very fast
  model with a 1M-token context, billed by Inception to your account (new accounts start with a free
  allowance). Inception's documentation does not say how it keeps or uses prompts, so check its terms
  before sending customer data.

### Digital employees

- **What you typed on the home screen while your message was being sent is kept** (DT Lab, v0.1.19).
  The home box stays open while ArkAgent picks the employee for a new message, which with a slow model
  can take a few seconds, and anything typed then was lost when the conversation opened. It now waits
  in the conversation's message box, unsent.

### Changed

- **The Mastra Bot image installs the dependency versions it was tested with.** It had no lockfile and
  took the newest release of everything at build time; it now builds from `agent-mastra/bun.lock`.

## 0.1.20

### Device control, phase 1: your own browser (desk #27)

- **A digital employee can work in your own Chrome or Edge, on the desktop app, if you switch it
  on.** It is off by default. Choose **Let digital employees use my browser** in the ArkAgent menu
  (tray or window menu); ArkAgent asks first, then opens Chrome or Edge with a separate ArkAgent
  profile that holds none of your saved passwords or sign-ins. Then choose which employees use it on
  the Computers page. Switching it off, closing that browser window, Stop or Quit ends it at once.
- **The same rules as the employee's own browser, through the same gateway.** Every action is
  checked against the element the server saw, decided by the same boundary (submitting, sending,
  paying, buying, deleting and now unsubscribing and confirming wait for a person), and recorded in
  the audit trail marked as your browser. It never opens an address on your own network (router,
  printers, other computers), and it has no files or command line on your computer.
- **You can see it and take over.** A band above every screen says which employee can use your
  browser and when one is working in it, with **Take over** and **Stop**.
- **Fixed: a submit button without a telling label went through without asking.** The employee's
  browser now reports which buttons submit a form, so the default "ask before submitting" rule holds
  a plain "Verify" or "Continue" button in a form, as it was meant to.

### Digital employees

- **Fixed: when one digital employee asked a colleague for something, you never saw the
  colleague's answer.** Only the employee that asked was shown it, and a small local model could
  report back with "Customer Support got back to me" and nothing else. The colleague's answer now
  appears in your conversation word for word, under the colleague's name, before the employee that
  asked reports on it, and that employee is told to pass every point on rather than sum it up.
- **Fixed: an approved routine could fail because it named no real conversation.** When a digital
  employee sets up or moves a routine and names a conversation that is not one of yours (a small
  model wrote "this current conversation"), the routine now posts into the conversation you asked in.
  The request you approve shows that conversation by name, and approving it runs exactly that.
- **Fixed: the first words of your next message could go nowhere.** After you start a conversation
  from the home screen or New chat, the message box of the conversation it opens now has the cursor,
  so you can keep typing while your digital employee answers. Before, the cursor went away with the
  screen you sent from, and what you typed next was lost until you clicked the box.

### Security

- **A public page could still redirect an employee's browser to the office network** (device control,
  finding 1; DT Lab v0.1.19 step 9). The server refused a private address only when an employee asked
  to open it, and the check added in device control phase 1 never saw redirects, because the browser
  driver shows only the first address of a redirect. Both the employee's own browser on the desktop
  and the person's own Chrome or Edge now refuse every request to a private address at the browser's
  network layer, redirect hops and names that resolve to a private address included.

### Desktop

- **An older Docker Compose now says what to update** (DT Lab, v0.1.19). Compose 2.26 stopped the
  start on "unknown flag: --pull", which named nothing to install. The app now says Compose is too
  old and how to update it on this system.

## 0.1.19

### Approvals in the middle of a run (desk #5)

- **A digital employee's action can wait for a person.** Each tool can be set to run, ask a person
  first, or never run. With no setting, a tool that changes something asks first and a read-only one
  runs. In the employee's own browser, clicking anything that submits, sends, pays, buys, transfers
  or deletes waits for a person by default, as does pressing Enter outside a search box. An
  administrator can change these rules on Boundaries. The employee says the action is waiting.
- **When the person decides, the work carries on in the same conversation.** Approving runs exactly
  the call that was asked for, with the stored arguments, never ones made up again. In the browser it
  presses exactly the element that was approved, and nothing at all if the page changed meanwhile.
  Declining runs nothing. Either way the employee is told and continues. This works for built-in
  employees and for the hired employees that run in the bundled agent service.
- **Requests is the one place for everything waiting on you, with a count in the sidebar.** It lists
  held tool calls with their exact arguments, held browser actions, a lead's change requests, and the
  approval cards employees raise in chat. A card answered in the chat clears from Requests, and one
  decided in Requests answers the card (desk #69).
- Every request, decision (who, when) and execution is in the audit trail.

Known limits: after a held browser action is decided, the employee reports the outcome but cannot use
its browser again until your next message. A request expires after 7 days without a note in the
conversation. On the model on this computer, the in-chat approval card is one of the tools left out
of a turn when the prompt would not fit; the held actions above do not depend on it.

## 0.1.18

### Digital employees

- **A colleague's answer was lost when the model on this computer was slow** (DT Lab, v0.1.17 step 4).
  A hand-off gave the colleague five minutes, but the model on this computer can spend longer than
  that reading a long prompt in silence, so the lead's "Asked Customer Support" stayed alone in the
  chat and the hand-off was asked again from the start behind the first. It now waits as long as the
  rest of the stack waits for that model (30 minutes), and the answer comes back into the conversation
  even if you left it meanwhile.
- **The `@` menu was empty when opening an employee you had not talked to yet** (DT Lab, v0.1.17 step
  5). That screen offered nobody to pick, and a message meant for Chief of Operations went to Customer
  Support. It lists your digital employees, and an `@` for somebody else starts the conversation with
  them.

### Payments

- **Stripe, beside Paddle, in test mode only** (`ARK_BILLING_PROVIDER=stripe`): checkout, signed and
  idempotent webhooks, plan change, cancel and the customer portal; a live key is refused. Nothing
  changes for a deployment that does not choose it. See docs/ark/26-stripe.md for what is verified (unit
  and integration tests against a fake Stripe) and what is left before live.

### Desktop

- **Closing the app on Linux cut the digital employees off until Stop and Start** (desk #71). With Docker
  Engine, the containers reach the server and the model on this computer through relays the app runs,
  and those ended with the app while everything else kept running, so reopening it showed a healthy
  stack whose every employee answered "connection refused". Reopening now puts the relays back, for the
  server and for the model (whose port is read from the running model itself). If they cannot be put
  back, or the model has stopped, the app says so and Start fixes it.
- **Podman: the desktop server listens only on this computer when the containers can still reach it**
  (desk #40). At each Start a throwaway container checks whether it reaches this computer's loopback;
  only then is the server loopback-only. Where it cannot (rootless Podman on Linux, by default), the
  server listens on every interface as before, and with the model on this computer chosen the Start
  says the containers cannot reach the model.
- **NVIDIA Nemotron 3.5 Bolt E4B, as an opt-in model on this computer** (desk #64). Offered from 16 GB
  beside the Gemma models, with its licence (OpenMDW-1.1, commercial use allowed) on the screen. Gemma
  stays the recommendation and the automatic choice; Nemotron runs only when you pick it, and a model you
  picked is now kept at the next start even when another one is also downloaded.

### Security

- **Dependency audit cleared**: patched versions of better-auth (critical), zod, vite, happy-dom,
  Mastra, undici, qs, body-parser, follow-redirects, seroval and systeminformation. Three advisories
  with no usable fix are recorded as dated decisions (until 31 January 2027) in
  security/audit-allowlist.json, with the reasons in docs/ark/15-security-review.md.
- **Device control, step 1** (desk #27): docs/ark/25-device-control.md records what a digital employee
  on the desktop can reach today and the gaps against "no submit, pay, send or delete without a person
  approving", with 20 Greek/English test tasks and 10 prompt-injection trap pages
  (security/device-control-traps/).
- **A digital employee's browser could open any address on the customer's network from the desktop**
  (device control, finding 1): the setting that lets the server reach its own Bots also opened every
  private address to browsing, the router page and the NAS among them. The desktop now keeps the
  server's reach and refuses private addresses to the browser (`AGENT_COMPUTER_BROWSE_PRIVATE_HOSTS`).

## 0.1.17

### Hired digital employees know who they are and can reach their team

- **A hired employee was sent none of its role, tools or memory.** On the desktop every employee you
  hire runs in the bundled LangGraph service. The plan's run limit started those runs in a way that
  skipped the step adding the employee's role, its team tools (`team_ask` and the rest), its memory
  tools and its signed run. So the model saw only the page about the browser. Asked "who are you?",
  Chief of Operations described the browser, and asked to hand work to a colleague it said it had no
  way to. That step now runs on every way a run starts. Measured on the real path: the role reaching
  the model went from 0 to about 7,900 characters, and the lead is offered its team and memory tools.
  The hand-off was walked end to end: Chief of Operations asks Customer Support, Customer Support
  answers as itself, and the answer comes back to the lead.
- **A message with no `@` goes to your primary.** It used to be routed among every digital employee
  you can see, the deployment's own included, and a "hi" or "who are you?" landed on the deployment's
  general one, which knew nothing of your team. With a team, your primary answers and hands work on;
  the home box says so. Without one, routing works as before.
- **An `@` for an employee who is not in the conversation starts a conversation with them.** It used
  to be answered by whoever the conversation started with.
- **An empty answer is explained.** The bundled Bot ended a run with nothing to show in silence; it now
  says the model returned an empty reply and what to try.
- The first line of a role no longer repeats a name that is also the title ("You are Chief of
  Operations, Chief of Operations").

Not in this release: on Linux with Docker Engine, closing the app still cuts the containers off from
the model and the server until Stop and Start (desk #71).

## 0.1.16

### Every digital employee answers in the customer's language

- **Every employee now has the same language rule:** reply in the language the customer or colleague
  writes in (Greek, English or Arabic), use English when unsure, keep names, amounts, VAT numbers and
  dates exactly as given, and say so rather than guess when a term cannot be written correctly. Until
  now only the ready-made roles had a language line, and it said to ask when unsure; the starter
  employees and any employee a person wrote themselves had none.
- Employees hired before this are read without the old line, so two rules that disagree never reach
  the model. Anything their owner added to the instruction stays.

### Model checks

- `scripts/starter-model-toolcheck.ts` asks in Arabic too (an email, a search, and a greeting that
  must be answered in Arabic), and `scripts/starter-model-benchmark.ts` takes `--prompt arabic`.

## 0.1.15

Fixes from the DT Lab's test of 0.1.14. Each was reproduced first, most of them by running the app,
server and hub and walking the DT Lab's steps in a browser against a stand-in model that records what
it is sent.

### A lead can hand work to a colleague

- **`team_ask` was refused for every built-in employee**, with "asking a colleague works from a
  conversation". Team tools were built before there was a run to ask as. They are now built for the
  run, as the hand-off and ask-a-person tools always were. A Bot at an endpoint was not affected.
- **Every hand-off was then skipped on Ark Hub** with "thread not found": the colleague answers in a
  new thread that nothing created, and the hub locks only a thread it holds. It is created first now.
- **A hired employee's own instruction told it to ask the person to bring a colleague in**, ahead of
  the team paragraph that gives it `team_ask`, and the lead believed the first. Colleagues on the team
  are now for the team tools; only someone outside it is for the person. Employees hired before this
  are read with the new line, and anything their owner added to the instruction stays.
- The colleague is told the lead's name, not its internal id.

### The model on this computer runs built-in employees

- **Every built-in employee's chat was larger than the local model's window** (22,182 tokens against
  16,384). Measured, most of it was the browser's kit for drawing screens: the A2UI catalog alone is
  50 KB of JSON, sent with every message. On a small window the screen kit is left out and the tools
  are narrowed, for built-in employees, both TypeScript Bots and the Python harness; a person's own
  connected model is sent everything as before. Expense Review's "hi" went from 98 KB to 15.5 KB.

### Conversation

- **Small talk is answered as small talk.** "How are you?" got a tour of the platform and a
  "Summary:" line. Every employee is now told to answer a greeting in a line or two, to keep headings
  and summaries for documents somebody asked for, and to answer "what can you do" for its own role.
  Built-in employees also get the self-description rule the Bots already had.
- `scripts/conversation-check.ts` asks every employee those questions on a real model and checks the
  answers. It needs a model key, so it is run by hand rather than in CI.
- **Conversations are named by the model the person uses.** A person on Claude whose local model was
  not running got no names; the deployment's model is now the fallback. The runtime's own naming, which
  ran the whole employee three more times per new conversation, is off.
- A tool whose list items allow `null` no longer fails a built-in employee's run with "Invalid JSON
  schema".

### Desktop

- **"Could not verify its app on port 3010" on every Linux machine with Docker Engine.** The ownership
  check counted the desktop's own relay (added in 0.1.14) as a stranger on the server's port. It no
  longer does, and a restart drops the old relays before binding new ones.
- **An app updated while the old stack was running** adopted it without offering the update, and Stop
  refused. An older stack is not adopted any more, and Stop takes down this folder's containers on the
  engine that holds them.
- **"The model is running" with no model running**: an out-of-date stack is now refused before the
  model is loaded, and a model stopped by a failed Start says so.
- The bundled bun is first on the PATH of the processes the desktop starts.
- An empty Digital Team page says where the shared employees are.

### Not done

- Nothing here was run on a real Windows or Linux desktop before release; the DT Lab's test is that.
- Podman still listens on every interface (0.1.14, desk #40).

## 0.1.14

Fixes from the DT Lab's test of 0.1.13 on a 16 GB Debian box with the model on this computer.

### The model on this computer answers built-in employees again

- **Every built-in employee's chat failed on the local model.** The runtime drove the deployment's model through OpenAI's
  newer Responses API, whose llama.cpp stream the SDK cannot read ("text part … not found"). A deployment model at any address
  other than OpenAI's own now goes to `/v1/chat/completions`, as a person's own connections already did.
- **One screen tool broke Gemma 4's chat template.** A parameter typed as a list (`["string", "null"]`) reached a Jinja filter
  the bundled llama.cpp does not implement, and every request failed with HTTP 500 ("NotImplemented: map: filter-mapping not
  implemented"). Tool schemas sent to the model on this computer (or to a local Ollama, LM Studio or llama.cpp connection) now
  name one type; hosted models are sent them unchanged. In the server and in all three Bots.
- **Thread titles** failed for the same reason and now go the same way. A small model's title that is not the short form asked
  for is still dropped by the runtime and the conversation stays "Untitled".

### Linux

- **The Bots could not reach the model on this computer.** It listens on `127.0.0.1`, and on Docker Engine a container cannot
  reach the host's loopback ("could not reach the model provider"). The desktop now relays the Docker bridge's address to it,
  and to the desktop server, so containers on this machine reach both and the local network reaches neither.
- **`agent-bot` could not resolve `host.docker.internal`.** It now has the same `host-gateway` mapping as the other Bots.

### Security

- **The desktop server and web app listened on every interface**, and in single-user mode every request is the computer's
  administrator. The web app now listens on loopback only, and the server on loopback wherever the containers can still reach
  it (Docker Desktop, and Linux with the relay above). Podman keeps the earlier behaviour for now. `LISTEN_HOSTS` sets the
  addresses for any deployment; unset, nothing changes.
- **The local model's key was on its command line**, readable by every account on the computer. It is now passed as
  `LLAMA_API_KEY`, which llama-server reads in its place (checked in llama.cpp b11696's own source).
- **DOMPurify 3.4.17**, for GHSA-cg2g-xh64-v4q7 (a `SAFE_FOR_TEMPLATES` bypass), which the release image scan rated
  critical.

### Smaller

- **The 30-minute wait for a slow model did not reach the desktop server.** Bun reads `BUN_CONFIG_HTTP_IDLE_TIMEOUT` before
  `--env-file` is applied, so the setting in `.env` was ignored and the server still gave up at five minutes. It is now set in
  the process environment of every host process.
- **A 16 GB computer was recommended Gemma 4 12B**, which does not fit beside the stack. 12B is now offered from 24 GB, and a
  16 GB computer gets E4B.

## 0.1.13

### An updated desktop app now updates what it runs

- **Updating the app changed only the window.** The desktop app kept the deployment it first downloaded (the server, the web
  app and the digital employees' images) for good, so installing a newer ArkAgent replaced the window and nothing behind it.
  None of the fixes to what an employee is told in 0.1.11 and 0.1.12 reached a computer that had installed an earlier version,
  which is why the Chief of Operations still said it had no title and no way to reach Marketing. When the app is newer than the
  deployment, Start now says so and offers **Update and start**, which downloads the matching version once and starts it. Digital
  employees, conversations, settings and keys stay as they are; an older app leaves a newer deployment alone.

### The offline model's first answer, the second half

- **The Bots' own call to the model gave up after five minutes.** 0.1.12 kept the connection from the Bot to the server alive,
  but the Bot's call to the model on this computer is silent too while the model reads its prompt, and Bun gives up on a silent
  connection after five minutes: the run retried, and ended with no answer at all. The Bot images and the desktop's server now
  wait up to 30 minutes (`BUN_CONFIG_HTTP_IDLE_TIMEOUT=1800`). Measured with a model that stays silent: the same call fails with
  Bun's limit lowered and completes with it raised, on both `agent-bot` and `agent-langgraph`.

### Team channels

- **`@` a colleague and the lead passes it on.** A team channel runs on its lead, so `@Marketing` reached the Chief of Operations,
  who answered as itself. The lead is now told, beside the message, who it was for and to ask them with `team_ask`, and it replies
  with their answer under their name. The colleague still does not post in the channel directly.

## 0.1.12

### A first answer on this computer is no longer cut off

- **Five minutes of silence ended the run.** A model on a laptop can spend minutes reading its prompt before it writes a word,
  and nothing travelled between the Bot and the server meanwhile. Bun's own `fetch` gives up on a response that stays silent for
  300 seconds, and the Bots closed a quiet connection after 120, so the first message after installing ended with "The socket
  connection was closed unexpectedly" after five or six minutes. All three Bots (`agent-bot`, `agent-langgraph` and the default
  harness `agent-langgraph-agui`) now send a comment line every 8 seconds while a run is quiet, which every reader of the stream
  ignores, and the two Bots no longer close a run for being quiet. Measured: the same call that fails at 300 s with silence
  completes at 330 s with the comment lines. The first message on the largest offline model can still take minutes; the answer
  now arrives.
- **Smaller prompts on this computer, in every Bot.** The tool trimming added in 0.1.11 ran only in the default harness. It now
  runs in `agent-bot` and `agent-langgraph` too, and `docker-compose.yml` passes `BOT_CONTEXT_TOKENS` to both.

### A digital employee knows who it is, on any model

- **One system message, the role first.** The role used to arrive third, after the computer guidance and the whole screen
  catalog, and as separate system messages. A model on a free OpenRouter plan answered "I'm Command, an AI assistant", described
  the screen catalog when asked what it could do, and said it saw no marketing agent. Some OpenAI-compatible providers read only
  the first of several system messages, and a small model gives most weight to what comes first. Every Bot now sends one system
  message that opens with the employee's own role, then what it holds, then the computer guidance and the catalogs.
- **The Models-page choice reaches every Bot.** The model chosen on the Models page was sent to every employee but read only by
  `agent-langgraph`; an employee on the default harness answered with the model its container was started with and nothing said
  so. The harness now reads the same header, with the same refusals, and a header it cannot read is a run error rather than an
  answer from another model.
- **What reached the model is written down.** Each run writes one line to the Bot's log: the model and the host it was reached at,
  the size of the system message and of the role, the opening of the role, and the tools offered and left out. No key and no
  conversation. If an employee ever answers as a stranger again, the line says whether the role was never sent or was sent and
  ignored.
- **Free models are labelled.** The model form says so when the model is a `:free` one: they are shared and small, and often
  ignore a role or cannot use tools such as asking a colleague.

## 0.1.11

### A digital employee knows who it is, and its team

- **The role reached nobody.** On the default agent framework (LangGraph) the integration threw away the first system message of
  every run, and that is where the server puts a digital employee's standing role: its name, title, instructions, team and the
  rule about saying where an answer came from. Every employee on that framework answered as a generic assistant ("I have no
  title", "I have no tool for messaging other agents", "I'm not the Chief of Operations"), whichever model it ran on, and the
  lead never learned it had a team. The role now reaches the model on every run, for a hosted model and for the model on this
  computer alike. Employees you already hired need no change to benefit.
- **"What can you do?" answers from the role.** An employee asked who it is or what it can do answers as its role, by name and
  title: its duties, the skills it holds, what it is connected to, who it hands work to and that it remembers. The first line of
  the computer guidance no longer reads like an identity ("a digital employee with a computer").
- **A lead on its own says so.** The lead of a team of one used to be told nothing about a team, so asked whether it could work
  with the others it answered that it had no tool for it. It now has `team_list`, says plainly that nobody else is on the team
  yet, names the roles it would bring in and can propose them with `save_bot`.
- **The team channel names who answers.** Each reply in a team channel carries the speaking employee's name and picture.

### Cost and size

- **A model on this computer fits its window.** A "hi" was a request of about 21,000 tokens against a window of 16,384, which the
  model refused. The largest offline model (Gemma 4 26B A4B, offered from 27 GB of memory) now starts with a window of 32,768, and
  when the window is known the Bot sends only the tools a turn needs: the browser, asking the person and the employee's own team,
  grant and memory tools always; charts and forms, the file and command tools and the tools that make new employees when the
  person's message, or the thread so far, is about them (English, Greek and Arabic words). The model is told what was left out.
  The desktop app writes the window as `BOT_CONTEXT_TOKENS`; unset, every tool is sent as before.
- **Anthropic prompt caching.** Every step of a run re-sent the whole role, guidance and tool list, which on a browser task is
  ten or twenty times twenty thousand tokens at full price. The end of the system prompt is now marked cacheable, so Anthropic
  reads it back at a fraction of the price. Not measured against a real Anthropic account.

### Models page

- Only what can be used now is listed: the "Not available" section is gone, and Ollama, LM Studio and llama.cpp appear only while
  they are running.
- Adding a model lists every model the provider returned in a dropdown (it counted 14 and offered 3); a model name can still be
  typed.

### The digital employees

- Every role now works in Greek, English and Arabic and keeps names, numbers, dates and legal terms exact.
- Sales and Marketing draft only and end every message to somebody outside the company with the approved opt-out line (Greek and
  English; no Arabic wording is approved, so they ask for it).
- New skills: Sales (Objection handling, Discovery questions), Marketing (Consent and unsubscribe check), Front Desk (Complaint
  handling), Inventory and Logistics (Supplier scorecard). Employees you already hired keep the text they were hired with: hire
  the role again to get the new text.

## 0.1.10

### Setup: one page for the AI, a faster first run, and a model that works offline

- **One page.** The agent framework, the AI (on this computer, ArkAgent's server, or a provider and key) and the key are chosen on
  one page instead of two. The framework is behind "advanced" and defaults to LangGraph, which works with every AI. A framework
  that cannot work with the AI chosen (the Claude agent runs only on an Anthropic key) is shown disabled with the reason, and is
  refused before anything is downloaded; the old "No API key needed" wording was wrong and is gone.
- **Faster first run.** The container images are pulled four at a time, the dependency install runs beside them, and the
  offline model downloads while ArkAgent installs. Not measured on a real PC; a 5 to 15 GB model still depends on the internet.
- **A downloaded model keeps going.** An interrupted download pauses and resumes by itself and says so in words instead of
  stopping on "error sending request".
- **Offline model with the full agent.** It uses the same framework, tools and browser as any other AI (the failure
  "agent-harness stopped: Set ANTHROPIC_API_KEY" came from choosing the Claude agent). Larger models (12B, 26B A4B) are offered
  for computers with 15 GB or 27 GB of memory, and a computer with a graphics card uses the Vulkan build, falling back to the
  processor if it does not start.
- **Look.** The welcome, every setup step, the app's shell, every settings and admin page and an empty conversation carry the
  company's colours, typeface and the ArkAgent character. The desktop and app icons fill the square (the head is about nine tenths
  of its width; the desktop icon's margin is 2%, was 6%).

### The team

- **The team channel opens.** It was refused with "more than one digital employee, which is not supported yet". It runs on the
  lead, which answers and brings colleagues in; their answers come back in the lead's voice with their name on it.
- **A lead on the Claude agent can use its team.** That framework's adapter dropped the employee's role, team and tool list and
  treated every server-side tool as the browser's; both are now delivered (docs/ark/23-digital-employees.md).
- **Hand-offs go deeper, with a ceiling.** `BOT_HANDOFF_MAX_DEPTH` now defaults to 5 (was 1) and the new
  `BOT_HANDOFF_MAX_PER_REQUEST` (default 20) caps every hop one request causes, across runs. A run that was handed work now
  carries its depth on, which it did not for employees that call their tools back. **Upgrade note:** a Helm release sets these
  from `config.handoff`; `values.yaml` has the new defaults and a new `maxPerRequest` key.
- Conversations, the sidebar, the header and pickers show the digital employee's own picture instead of a generated pattern.
- The model-facing wording says "digital employee" rather than "bot".

### Digital Team

Marketplace and Agents are one page, **Digital Team**: your employees, ready-made ones to hire, those shared with you, creating
your own and sharing one. `/marketplace` redirects to it; listing pages and admin review are where they were.

### Models and links

Settings, Models marks Ollama, LM Studio and llama.cpp "Running" or "Not running" by asking them (`GET /api/models/local`), and
lists the model ArkAgent downloaded as "ArkAgent offline model" (the desktop writes `ARK_OFFLINE_MODEL_LABEL`). Links to other
websites, such as "Get a key", open in the browser from the desktop window; a new `app-links` capability allows only that.

### Connect your Data

"Connected accounts" is **Connect your Data**: every service on the list says whether it is connected, ready, needs setup, or is
not built yet. New read-only **Microsoft 365** connector (Outlook mail, Calendar, Teams chats, SharePoint and OneDrive files) over
Microsoft Graph: **not yet tried with a real Microsoft account**, and it needs an app registered in Microsoft Entra
(docs/ark/24-connect-your-data.md). `revokeUrl` is optional on a catalogue entry (Microsoft has none).

## 0.1.9

### Requests: a digital employee asks before it changes a colleague's work

A new Requests screen (and a count in the sidebar) holds changes one digital employee wants made to another's routines,
instructions or memories. Nothing is applied until you approve it, a request nobody answers lapses after seven days, and each
ask and decision is in the audit trail. New tables: `approvals` (migration 0062).

### The lead of your team looks after it

The lead can list its colleagues, read what each does and how it went, switch a colleague's routine off or on, ask a colleague
for work, and ask you, through Requests, to change or delete a routine or memory or to rewrite a colleague's instructions. Other
digital employees on a team can see who is on it and ask a colleague. Digital employees of one person can ask each other, without
an administrator's grant, in the team channel; the default chain depth (`BOT_HANDOFF_MAX_DEPTH`, 1) still means a colleague the
lead asks cannot ask a third.

### A team channel

The Agents page has a Team channel button once you have two digital employees. It is one channel with all of them, led by the
lead, kept in step as you add and delete employees.

### Memories

Each digital employee keeps up to 100 short memories that it reads at the start of every conversation. It adds one when you ask
it to remember something and drops its own when told; you read, add, correct and delete them on its Memories page. Passwords, keys
and card numbers are refused. New table: `agent_memories` (migration 0063).

### A team: a primary digital employee, and every employee knows its colleagues

The first digital employee a person makes now leads their team; they can choose another on its General page ("Make
primary"), and the lead shows a "Primary" tag. If the lead is deleted, the one that has been there longest takes over.
Every employee is now told who its colleagues are and who leads, so asked for something outside its role it says which
colleague owns it and what it would ask them, and asks you to bring them in. It does not claim to have contacted
anyone. A shared employee is not told about someone else's team.

The lead does not yet have tools over the others (giving them work, reading their reports, switching routines off), and
channels are still one employee each; both are written up in docs/ark/23-digital-employees.md with what they wait on.

### The General page shows and edits the full instructions

An owner can read and edit the full standing instruction of a digital employee (up to 8,000 characters). Empty means the
Role is the whole instruction. Editing the Role replaces the long instruction, as before.

### Long conversations cost less

The built-in agent sent the whole conversation to the model on every turn. It now sends the standing role, the last 12
turns, and earlier tool results shortened to 2,000 characters, and leaves out the oldest turns when the rest is over 60,000
characters, telling the model so it asks rather than guesses. The limits are `BOT_HISTORY_TURNS`,
`BOT_HISTORY_CHARACTERS` and `BOT_TOOL_RESULT_CHARACTERS`. A very long conversation now forgets its beginning.

### "Digital employee" everywhere

The administrator console, server messages, the setup window and the desktop's own messages say "digital employee"
where they said "Bot". Names used by the software itself (services, events, settings) are unchanged.

## 0.1.8

### The marketplace has 17 digital employees, each with a real job

The marketplace now offers Sales, Front Desk, Marketing, Accounting, Customer Support, Inventory and Logistics,
Personal Secretary, Chief of Operations, Sales Engineer, Finance, Programmer, Chief of Staff, Designer and
Coding Engineer, besides the earlier Research Analyst, Writing Editor and Code Reviewer. "A role you write yourself"
sits at the end of the list. Customer Support, Personal Secretary, Chief of Operations and Finance are the earlier
Support Agent, Executive Assistant, Operations Coordinator and Finance Assistant under their new names, so nothing
is listed twice; digital employees already added keep working.

Each one has a personality and a job. Ask it who it is and it answers as that role, in the first person: its work, who
it works with, who supports it and what it can do, and it names the company when your account has a company name.
It also knows it is one digital employee in a team that cannot do everything alone: it says who it would ask and asks
you to bring them in, and does not claim to have contacted anyone. A role's page shows all of this.

Adding one also adds its skills (three or four each, such as "Prospect brief", "Quote draft" or "Reconcile two
lists") to your Skills page and switches them on for it. It lists the accounts it will ask you to connect and the
servers it would use; nothing is connected for it. Skills declare no tools, so adding a role grants nothing.

An instruction longer than the role description is kept with the digital employee (new nullable column
`agent_profiles.persona`, added at the next start) and is sent in its place. Renaming a digital employee no longer
overwrites its instruction; rewriting the role description does, as before.

### The product says "digital employee", never "bot"

In the app and the desktop setup window, text a customer reads now says "digital employee" and "digital employees"
(the composer's Stop button, empty states, the setup screens, the marketplace, the skills pages). The administrator
console, the server's own messages and the desktop's native error messages still use the old word and are next.
"Coworker" is unchanged for now.

## 0.1.7

### ArkAgent opens dark, and can be switched to light

Dark is now the default for everyone who has not chosen otherwise; Settings, Preferences, "Dark theme" turns it
off. The colours were moved towards Grok and openbot.run (warm near-black and off-white, rounder shapes), with a
little of BlackArk's Ember: selected text, focus rings, the send button and switches. This is the first pass on
colour and shape; the layout of individual screens has not been redrawn yet.

### The ArkAgent character is the icon

The application icon (Windows, macOS, Android, iOS and the installable web app), the logo at the top left of the
app and every coworker's default picture are now the character's face, cut from the portrait the owner supplied.

### A coworker can have its own icon

A coworker's General settings have an Icon row: choose a PNG, JPEG or WebP picture, or go back to the default.
The picture is cropped to a square and shrunk to 128 pixels before it is stored. Only the coworker's owner (or an
administrator) can change it. The database gains one column, added automatically at the next start.

### The Your agents page scrolls

With more than a handful of agents the rest could not be reached or switched on. The page now scrolls.

### Settings, Models lists what can be added

The page was only an Add button until a model was connected. It now lists every model provider on offer, with a
button to add each one. A connection test to Ollama, LM Studio or llama.cpp that fails now says that it is a
program installed and started on the computer, not part of ArkAgent, and which address was tried.

## 0.1.6

### The setup progress panel shows how far a download has got

A step that downloads something of known size, such as the model, now shows a bar, "1.3 GB of 5.2 GB · 25%"
and, once a speed has been measured for a few seconds, how long is left. Steps whose size is not known
still show the amount downloaded so far.

### The desktop can run a free model on the computer itself

The model screen now starts with "On this computer": ArkAgent reads how much memory the computer has,
picks Gemma 4 E4B (12 GB or more) or E2B (8 GB), downloads it once from Google's own repository, checks it
against a recorded SHA-256, and runs it with llama.cpp on the loopback address with a key made for that run.
Nothing is sent anywhere and no account or key is needed. "ArkAgent's server" is listed next to it, marked
"Arrives with your ArkAgent account", and cannot be chosen yet. Your own key or server works as before.
Stop and Quit stop the model; a model left running by a crash is stopped at the next start. Not yet tried on
a Windows or Mac computer (docs/ark/22-starter-model.md).

### A deployment can offer a free starter model to people who have not added one

Somebody who has added no model of their own used to get "open Settings, then Models" on their first
message. A deployment that sets `ARK_STARTER_MODEL_URL` now answers for them with a small model it hosts
itself (docs/ark/22-starter-model.md). It has no quota and no price. Requests wait their turn in order,
and one that would wait longer than `ARK_STARTER_MODEL_MAX_WAIT_SECONDS` is turned away with a sentence.
Anybody who has added a model of their own is never moved onto it. Nothing changes for a deployment that
does not set the address. The Settings screen does not show it yet; `GET /api/models/starter` reports
whether it answers and how busy it is.

## 0.1.5

### Installing the release's own app no longer stops at a missing development tool

A computer that installs a release with its web app already built asks for only what the server and the
worker import, which is right: the build tools are not needed. The check that follows the install still
asked for every package every part of ArkAgent declares, so it stopped with `The installed package
@biomejs/biome is missing from .` and the setup could not finish. The check now asks for what the install
was asked to provide. The server and the app were also started from such an install and both answered.

## 0.1.4

### A Bot's computer starts on a machine that cannot limit processes

On a Windows PC whose container engine runs without the cgroup `pids` controller, every Bot's computer
failed to start, and the Bot's screen said `The supervisor could not reach Docker (… crun: controller
`pids` is not available …)`, about an engine that was answering. Each computer is created with a limit of
512 processes, and such an engine refuses to start a container that asks for one. The supervisor now builds
the computer again without the limit when the engine gives exactly that refusal, and remembers the answer, so
an engine that can enforce the limit still gets it. A computer an earlier attempt left behind with the limit
is replaced; the Bot's profile and workspace are untouched. Any other failure to start is reported as before.

### The web app is the release's own, not built on the computer

An installer with no company website address (`ARK_RELEASE_BASE_URL`) downloaded GitHub's automatic archive
of the version's tag. That archive is the source tree without the pre-built web app, so the computer
installed all of the app's build tools and built the page itself, which on a Windows PC took longer than the
three minutes ArkAgent waits for the app to answer: `the app is not answering on port 3010`, with
`Building app/dist` as the last line of `app.log`. It now downloads the release's own `source.tar.gz`, which
carries the pre-built page, the same file the website serves. A computer that already has a copy without the
pre-built page is brought up to date on its next start: the application files of the same version are
downloaded again, and its settings, credentials, saved data and containers are left alone.

## 0.1.3

### Deleting a leftover database works

A computer whose first attempts had stopped half way, then had its ArkAgent folder deleted, was offered
**Delete saved data** and failed every time with `Volume removal exited with exit code: 2`, then offered
the same choice again. The database service those attempts left behind (created, or still running) was
holding the data, and the engine refuses to delete a volume while any container mounts it. Delete now
stops and removes that installation's own database service first, then the data. It only touches
containers of the same Compose project; if anything else mounts the volume, nothing is deleted and the
message says so. The confirmation names the extra step.

## 0.1.2

### Ark Hub's image starts

The conversation service's container image (`ark-hub`) built and then stopped at once with `Cannot find package
'hono'`, because the image was missing the service's own libraries, so no conversation could be kept on any
computer. It carries them now, and the release checks start the image's code before it is published. 0.1.1's hub
image has this fault; use 0.1.2 or later.

### ArkAgent desktop: containers start on a Windows computer that does not hand out the `pids` controller

On some Windows computers the containers did not start, and setup stopped with `crun: controller `pids` is not
available`. The engine's virtual machine does not give the person's account the cgroup `pids` controller, and
Podman asks for it by default so that a container cannot start more than 2048 processes. When that exact refusal
comes back, ArkAgent now tells the engine it created (and only that one) to start containers without a limit on
processes, and starts the containers again once. A Podman or Docker the person set up themselves is never
reconfigured; they are told which setting to change.

When a part of ArkAgent stops during startup, the message now carries the last ten lines of that part's log, so the
error itself is shown. It used to show only the last line, which for the conversation service (Bun) is the
runtime's own version line and says nothing about the cause.

## 0.1.1

### ArkAgent desktop: the first setup finishes, and its dependency step is much shorter

The desktop app's setup stopped at "installing the deployment's dependencies" with `Workspace not found "hub"`,
because the release's source archive left out the Ark Hub package list that the install needs. The archive carries
it now, and a test keeps the archive and the desktop's unpacking in step.

The dependency step was also minutes long: it installed the whole project (about 170,000 files and 1.4 GB, most of
it tools that only build the web page) and then built the page on the person's computer. A release now carries the
web app already built, and the desktop installs only what the server and the worker need (about 545 MB). The first
start takes the shorter path by itself; an installation made from a source checkout still builds its own page.
Installations made from 0.1.0 keep the folder and files they have; delete the `ArkAgent` folder in your home folder
to take this version.

## 0.1.0

### ArkAgent: the desktop app and the service run without CopilotKit

The desktop app and the hosted service no longer depend on any CopilotKit service. Conversations are kept by
Ark Hub, which the desktop runs on the person's own computer and the cloud runs beside the server; nobody
signs in to anything to set it up, and nothing is sent to CopilotKit. Conversations a person had in an earlier
version's CopilotKit-hosted service are not moved: they were never on the computer. Their coworkers,
settings and saved keys stay.

The product is called ArkAgent, from BlackArk (Value Data IKE). The desktop installers, window, tray
and messages say so, and the setup folder it suggests is `ArkAgent` in the person's home folder (an
installation made earlier keeps the folder it already uses). The installers are the company's icon, name
Value Data IKE as publisher, and are **not signed yet**: Windows will show an "unknown publisher" warning and
macOS needs the person to allow the app in System Settings, until the company's certificates are in place.

The desktop app, the Android package and the iOS bundle are identified as `blackark.arkagent`. Customers
download ArkAgent from the company's website only: the app can fetch its release from a web address the
company chooses (`ARK_RELEASE_BASE_URL`), and each release now also produces `source.tar.gz` and `latest.json`
for that address. Downloads no longer have a 30-second limit for the whole file (the container engine's installer
took longer on an ordinary home connection and failed with "error decoding response body"): a download is
given up only when nothing arrives for a minute, and a dropped connection or a server error is tried three
times.

The first screen has the company's animation: the rack, the globe and the BlackArk mark, drawn on a dark card.

### Dictate messages and talk to a coworker in a live voice call

Deployments can configure transcription separately from their Bots' models, with a waveform composer
for recording, cancelling, transcribing, or sending speech. Optional OpenAI Realtime and Grok voice
adapters add a floating call widget. The live model handles conversation directly and delegates tools
and actions to the existing Bot in the same thread. Ending a call saves its transcript and a short
summary; later voice calls and typed messages receive that history. Calls start silently, and muting
affects the person's microphone. See [configuration](docs/configuration.md#live-voice-calls).

Voice summaries use the configured chat provider, including Anthropic keys and Claude or ChatGPT
plan sign-in. Retrying a failed summary refreshes its sidebar preview without replacing newer
activity. The macOS app includes the microphone permission description and audio-input entitlement
needed for dictation and voice calls.

### Find older conversations and keep chat preferences across devices

The sidebar loads older conversations as the person scrolls. Settings save the choice to emphasize
the agent or thread name in the database, with a preview. Agent directory cards have more space,
connected accounts use individual entries with stored app logos, and browser steps appear in a compact
expandable group instead of filling the conversation with screenshots.

## 0.0.15

### A model provider's own sign-in can stand in for an API key

`OPENBOT_MODEL_OAUTH_FILE` names a credential file holding a Google or xAI OAuth grant. Set it and
the server mounts `POST /api/model-provider/v1/chat/completions`, which answers an ordinary Chat
Completions request using that grant, refreshing the access token 120 seconds before it expires and
again on a provider 401, and persisting the rotation under a lock the writer and the desktop share.
Leave it unset, which is every deployment that does not set it, and the route does not exist.

The caller authenticates with a separate local bearer taken from that file, compared in constant
time, never with the provider's own token: a refresh token never leaves the server process. The file
itself is refused unless it is a regular file under 64KB owned readable by nobody else, and a Google
grant must name a quota project. The upstream host, path and headers are fixed, so nothing a caller
sends can redirect the request.

Google is reached through its native generation API rather than a compatibility endpoint, with a
translation layer that carries streaming, tool calls and their results, inline images and
function-call thought signatures across in both directions. An API-key connection is unchanged and
still uses the compatibility endpoint.

**A provider 403 no longer reads as an expired sign-in.** It usually means a missing project or
resource permission, which signing in again cannot fix, so only a 401 now raises "sign in again".

### Desktop setup shows progress, chooses its own local ports, and can sign in to a provider

Downloads report transferred bytes, every running step reports elapsed time, and running, completed
and failed stages are told apart. Back preserves the connections already entered.

OpenBot now chooses its local ports by binding them rather than assuming them, holds them until the
whole set is settled, and writes them to the deployment's `.env` so a restart keeps the same
addresses. That covers a port another program holds and a port Windows has reserved, neither of
which the old fixed defaults survived. A port that becomes unavailable between choosing and starting
now says so and asks for another Start, where it previously refused before trying.

Setup can create a CopilotKit project, and offers Google Gemini and xAI as API-key choices alongside
OAuth sign-in. Google sign-in requires this build's own registered desktop client and quota project,
set at build time or by environment variable, and refuses with a message saying so when it has
neither; xAI falls back to a public client and works in any build. `desktop/PROVIDER_OAUTH.md`
describes what a distributor configures.

A deployment left behind by an earlier installation can be detected and reset from the app, which
removes that deployment's database volume and nothing else.

Startup failures keep enough of the log to name the cause, with every secret value redacted, and
carry a support link a whitelabel build can point elsewhere.

### A Bot's image pull finds the Docker credential helper beside Docker

A Docker install whose credential helper sits next to the `docker` binary rather than on the desktop
app's own PATH failed the pull with a PATH error naming the helper. The directory holding the
resolved `docker`, and the directory holding what it points at when it is a symlink, are now appended
to the PATH the engine is invoked with. Appended, so an existing helper still wins, and the inherited
PATH is now kept rather than replaced, which it was not before.

### OpenBot starts only on the Bun it pins

An installed or cached Bun that is not the pinned version is no longer accepted, on install and on
every start, and OpenBot acquires its own copy instead. The version already on the machine is left
exactly as it is and simply not used.

### Organization sign-in survives a callback that arrives in pieces

The loopback listener that receives an organization or provider sign-in read the callback once and
gave up if the whole request had not arrived, and on Windows the accepted socket inherited the
listener's non-blocking mode, so a timeout did not apply. A good sign-in could be answered "Sign-in
did not match". Both paths now read until the request line is complete, with a real timeout.

### Compose file lists separate correctly on Windows

The separator between Compose files fell back to `:` everywhere, which is right on macOS and Linux
and wrong on Windows, where a drive letter contains one. It now follows the platform. This is
reachable on every platform now that a port overlay is passed, where before it was macOS only.

## 0.0.14

### A tool cannot be granted for an app this deployment has not added

Granting a Bot a connector's tool checked only that the person asking was an administrator, so a
grant naming an app that was never added was stored and then invisible — the page that reports a
grant nothing advertises is built from the connector's own row, and there was none. Adding that app
later put every such grant straight onto its Bots, with nobody having granted anything and nothing in
the trail saying so. The grant is now refused, naming the app. Taking a grant away is unaffected, so
a dead row an administrator can see is still one they can remove, and a tool a connector has stopped
advertising can still be granted: what a vendor lists today is not what somebody decided yesterday.

### The LiteLLM Bots keep the chosen provider on a model name that contains a slash

A model name the endpoint publishes with a slash in it — `qwen/qwen3-8b`, or the docs example
`openai/gpt-5.6-terra` — was treated as already carrying a provider. LiteLLM then took the first
half as the provider and sent only the rest, so a compatibility endpoint either failed with
`LLM Provider NOT provided` or received `gpt-5.6-terra` instead of the namespaced name. The ADK,
Strands, Agno, LlamaIndex and CrewAI Bots now keep the chosen provider in front, and the whole
model name reaches the endpoint.

### A Google Drive shortcut is read as the file it points at

Search and recent files return shortcuts as ordinary hits, and reading one by that id was refused
as a binary `application/vnd.google-apps.shortcut`. A document somebody had starred or filed as a
shortcut — the usual way a shared drive file is kept at hand — could be named and not opened. The
connector now follows the target once and reads that file the same way it would have if search had
returned it directly. A shortcut that names nothing, or another shortcut, is still declined.

### An MCP tool that answers in structuredContent is no longer read as empty

A tool that declares an output schema often puts the answer in `structuredContent` and leaves the
content list empty. That empty list was reported as "nothing was found", so the model filled the
gap from memory while the vendor had answered. The structured object is now read when the content
list had nothing to say. A tool that already sent text is unchanged.
The slash no longer names the provider on those five Bots, so a `BOT_MODEL` that relied on it to
reach somewhere other than `BOT_PROVIDER` is now read as part of the model name: `bedrock/…`,
`azure/…` and `openrouter/…` reach the provider `BOT_PROVIDER` names rather than the one written in
front of the slash. `BOT_PROVIDER` is the setting for that, and a model name written bare beside it
behaves as it did. The framework Bot `agent-langgraph` and the Langroid Bot are unchanged, because
neither read the slash that way.

### A Bot's computer no longer runs as root on Kubernetes

The image already builds `pwuser`, chowns `/workspace`, `/profiles` and `/app` to it, and the
all-in-one image drops to it through s6. A computer pod overrides the command to run the browser
process alone, so it never reached s6 and ran as uid 0. It now runs as `pwuser` in both the modes
this chart runs a computer in, `shared` and `sandbox`, with `HOME` and `BUN_INSTALL` set the way s6
sets them. `BUN_INSTALL` moves because its default is root-owned, and `bun add` in a Bot's shell
would otherwise stop working the moment the pod stopped being root.

**Kubernetes only.** The Compose and supervisor paths run `agent-computer/Dockerfile`, which builds
no such user and is still uid 0. That is the rest of the residual #261 named and is not this change.

**What it buys, and what it does not.** It is not a containment boundary against a Bot's own shell:
the image grants `pwuser` passwordless sudo for apt-get/apt/dpkg, which escalate to root by design,
and gVisor plus a computer per Bot remain the actual boundary. Nor does it change which Pod
Security Standard the pod meets: `runAsNonRoot` is a **restricted** control, not a baseline one,
and restricted also wants `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]` and a
seccomp profile, which are deliberately not set here for the sudo reason above. The pod met
baseline before this and still does not meet restricted after it. What it does buy is the org
policies and admission rules that reject uid 0 outright, that root-owned data stops accumulating
in the volumes, and that a bug yielding a constrained primitive lands as 1001.

**Before upgrading an existing release, two things.** The kubelet applies `fsGroup` only where the
volume plugin says it can: the EBS, PD and Azure Disk CSI drivers do, `hostPath` does not, and
hostPath is what rancher/local-path-provisioner hands out by default, which is the default
StorageClass on k3s. On storage that cannot, the computer now refuses to start and says so, rather
than coming up healthy with a browser profile Chromium silently replaced, which is what it did
before this release. Chown the directory, or set `computers.podSecurityContext: null`. And an
upgrade run with `helm upgrade --reuse-values` does not pick up a new key at all, so it keeps
running as root and says nothing; pass the value or drop the flag.

**In `computers.mode: sandbox`, existing Bots keep their old computer.** The server copies the pod
template into a Sandbox when it creates one and never updates it, so only Bots created after the
upgrade run as 1001. The server does restart, because the template checksum changes, which makes it
look like the change landed everywhere. The only lever today is `reset`, which deletes that Bot's
volumes and its logins.

`fsGroupChangePolicy: OnRootMismatch` is set deliberately. Unset means `Always`, which walks every
file on every mount; a real Chromium profile is tens of thousands of small ones, and in `sandbox`
mode that pass would run again on every resume from idle.

### Which email domains may sign in, decided by the deployment rather than the provider

Nothing in OpenBot filtered who could sign in. `INITIAL_ADMIN_EMAILS` decides who is an
administrator once they are in, which is a different question. The providers do not answer it
either: `MICROSOFT_OAUTH_TENANT_ID` defaults to `common`, which is any Microsoft account including
personal ones, and Okta has no equivalent setting. So a deployment reachable from the internet
admitted anybody who could complete the flow, as a non-administrator with access to its Bots.

`SIGNIN_ALLOWED_EMAIL_DOMAINS`, or `config.allowedEmailDomains` on the chart, names the domains
admitted. It is checked against the address the provider returns, in the same two hooks the removal
deny list uses, so it covers a first sign-in and an account that already exists. A refusal writes a
`session.refused` audit row naming the reason. Empty means no opinion, so nothing changes for a
deployment that does not set it.

Matching is exact with no wildcards, for the reason `AGENT_ENDPOINT_ALLOWED_HOSTS` gives:
`example.com` admits neither `sub.example.com` nor `evil-example.com`. Both sides go through the
same IDNA normalisation, so a list may be written `@Example.COM.` or in punycode and still mean
what it says.

**It is a filter, not a boundary, and the deployment is told so.** OpenBot does not require a
verified address, and Entra's `email` claim comes from a directory attribute that the signing-in
tenant's own administrator writes. Two consequences, both now enforced at start-up rather than
documented and hoped for:

- Naming domains while `MICROSOFT_OAUTH_TENANT_ID` names no directory is **refused**. That is
  `common`, and equally `organizations`, which Microsoft describes as admitting any work or school
  account in any directory, and `consumers`. Anybody can create a tenant and write your domain into
  their own user, so the list would refuse the honest and admit the rest while reading as a
  control. Set your directory GUID.
- A list that names nothing, which `SIGNIN_ALLOWED_EMAIL_DOMAINS=@` and a stray `.` both produce, is
  **refused**. It is a non-empty list no address can match, and left to run it turns every visitor
  away with nothing said at boot.

A deployment that names no domains and leaves the tenant multi-tenant warns instead of refusing,
because genuinely multi-tenant is a real deployment.

### No sign-in cannot be combined with a public address

`OPENBOT_SINGLE_USER=true` admits every request as one administrator. The flag is how somebody says
they meant that, and it still is. What was missing is the second question: one administrator and no
sign-in is a thing you run where only you can reach it, and nothing checked the address.

It is now refused alongside an `OPENBOT_PUBLIC_URL`, `OPENBOT_APP_URL` or `TRUSTED_ORIGINS` entry
that the public internet routes to, and the refusal names the address it objected to. This is the
rule the chart already applies twice, in `validation.yaml`, moved to where a deployment that never
goes near Helm is asked it too: `.env.example` ships the flag on so that a clone runs, and README's
"Deploy it" hands that same `.env` to `docker run`, where the only thing separating a laptop from a
server is an address.

**Public, not "not loopback", and the difference is most of the deployments this flag has.** A home
server at `192.168.1.10`, a Tailnet address, a VPN address, `openbot.local`, a bare hostname with
no dot in it: none of those is loopback and none of them is a stranger's to reach. Refusing them
would refuse the feature's own audience, and the only way out would be to turn off the flag that
describes what the operator is doing. Those run, and warn once at boot that anybody on that network
is the administrator. Loopback is silent. A value that cannot be parsed as a URL counts as public,
because a value nobody could read is not one anybody checked.

Nothing on loopback changes, so the local workflow the flag exists for is untouched, and neither is
the chart's `config.singleUser` trial mode, which sets no public address. A deployment naming an
external authority through `OPENBOT_ORGANIZATION_AUTH_URL` is unaffected too: the authority wins
before this is consulted. Explicitly NOT gated on `NODE_ENV`: the image and the chart both set it
to `production` for every deployment including that trial, so it says nothing about who can reach
a deployment.

`docs/architecture.md`, `docs/deployment.md` and `docs/configuration.md` all described the old rule
and now describe this one.

### The EKS cluster recipe puts the node's IAM role out of a Bot's reach

A Bot has a shell, and a shell reaches whatever its pod reaches, including the instance metadata
service at 169.254.169.254 that hands out the node's IAM role. The NetworkPolicy excepts that
address, but it is off by default and does nothing on EKS until the VPC CNI is told to enforce it,
so the cluster config in the chart README now sets `disableIMDSv1` and `disablePodIMDS` on the node
group, which closes it at the node whatever the CNI is doing.

`disablePodIMDS` is the line that does the work: it sets the hop limit to 1, and that governs the
IMDSv2 token PUT, so a pod one hop further out than the node cannot get a token. `disableIMDSv1` is
written beside it to say so out loud rather than to change anything, because eksctl defaults it to
true and sets `httpTokens: required` for either flag. Pods on the cluster network are covered; one
running with `hostNetwork: true` is on the node and is not.

**It costs something, and the recipe says so.** The EBS CSI driver reads instance metadata from
IMDS, and its own documentation asks for a hop limit of 2 or greater in a containerized environment.
A hop limit of 1 also rules out `MutableCSINodeAllocatableCount`, which requires IMDS to be the
driver's metadata source. Take these two lines out if you need that.

Nothing in OpenBot wants pod-level IMDS: the chart reaches AWS through IRSA. Documentation only; no
chart template changed, and an existing cluster is unaffected until its node group is recreated.

### A large text file says so on the composer before it is sent

The model reads the first 120,000 characters of an attached text file and the rest is dropped. The
part said so to the model and nothing said so to the person attaching it, so a 1MB CSV was answered
from roughly a tenth of itself with nothing on screen to explain the answer. A staged file over that
ceiling now carries "may be cut" beside its size, with the exact number on hover. Warned, never
refused: the whole file is still uploaded and still stored.

Whether a file is text is decided by what the server read in its bytes, not by what the browser
called it, so a file the browser labelled an image and the server read as text is warned about too.
That is the file the old reading would have missed.

### ADK and Langroid Bots can call the tools OpenBot supplies

Both answered text prompts on an OpenAI key and neither could reliably use the tools the deployment
supplies them, so a Bot on either harness could talk but could not act. ADK now registers the
documented `AGUIToolset`. Langroid now sends each run's tool schemas and its complete message
history, tool results included, so a tool's answer reaches the model that asked for it. Each run
keeps its own tool and history state.

### Built-in Bots carry a model provider's sign-in failure through as itself

A built-in or LangGraph Bot whose model credential had expired ended the run as a generic failure,
which reads as the Bot being broken. The run now ends with `OPENBOT_MODEL_AUTH_REQUIRED` and says to
sign in to the model provider again.

The built-in Bot's tool loop also moved to the server, which owns the grants that decide what a tool
may do. The harness is given model input alone, and a tool result is resolved against the call that
produced it, so a Bot can carry a multi-step task across several tool calls rather than losing the
thread after the first.

### A deployment can name an organization authority that decides who it admits

`OPENBOT_ORGANIZATION_AUTH_URL` points at an OpenBot deployment configured with Google, Microsoft or
Okta, which verifies who somebody is and what roles they currently hold. It is separate from any
Intelligence connection, and the authority keeps its own secrets.

Naming one settles the sign-in question by itself: it wins over `OPENBOT_SINGLE_USER`, so a
deployment carrying a leftover single-user flag admits verified people rather than admitting
everybody as one administrator.

### A coworker can be a file of its own

The example package declared every coworker in one `agents.yaml`, so adding one meant editing a file
somebody else was editing too, and handing somebody a coworker meant handing them a fragment to
paste into the middle of theirs. A package may now also keep a coworker per file in an `agents/`
directory beside `agents.yaml`, and both are read. A package that keeps everything in `agents.yaml`
loads exactly as before. A file holds the coworker on its own or a list under `agents:`, only
`.yaml` and `.yml` are read, and files are read in filename order. Two declarations of the same id
stop the server and both files are named, rather than one quietly winning on the order a directory
was listed in. The directory is in the package checksum, so a coworker added or edited there is a
package change a running deployment notices.

### Ten more example coworkers, each doing one job

The example package shipped three coworkers, which is enough to prove the format and not enough to
give anybody ideas, and writing a `role_description` cold is the part that decides whether a
coworker answers usefully or vaguely. Ten more ship in `examples/fintech/agents/`, one file each:
reading an expense claim against the policy as written, turning a meeting note into the follow-ups
actually in it, drafting release notes from what shipped, triaging a support ticket, answering a new
starter from the handbook, writing a brief that names what it could not find, writing up an
interview with question, answer and observation kept apart, handing an on-call shift over from the
record, assembling what is known before a renewal decision, and grouping customer feedback into
themes it can cite. Each says what the job is, what the coworker must not do, and what to say when
it cannot find something. They grant nothing: a coworker names skills, a skill names tools, and what
it may call is what an administrator has granted. Delete the ones you do not want.

### Built-in and Mastra Bots can run on Anthropic API keys

The example built-in Bots and the Mastra Bot now use the selected model provider instead of
assuming OpenAI. A deployment with `BOT_PROVIDER=anthropic`, `BOT_MODEL=claude-sonnet-4-5` and an
Anthropic key routes built-in model calls, tool selection and Mastra runs through Anthropic's native
API. Source startup no longer waits for the unused OpenAI-only sample when Anthropic is selected.

### The Agno Bot answers on an OpenAI key

Picked with an OpenAI key, the Agno Bot failed every run before reaching OpenAI. Agno sends a
temperature and a `top_p` with each request, and LiteLLM refuses both for `gpt-5.5`, the model
Compose passes when the setup screen names none, so the run ended in `UnsupportedParamsError`. A
parameter the model does not take is now dropped instead, the way the LlamaIndex Bot already does
it. The Anthropic key and an OpenAI-compatible endpoint behave as before.

### The Pydantic AI Bot starts on an Ollama model named with its tag

Ollama names every model with a tag after a colon, as in `llama3.1:8b`, and that is the name the
setup screen passes on for an OpenAI-compatible endpoint. The Pydantic AI Bot took any colon in the
model's name to mean the name already carried a provider, so Pydantic AI read `llama3.1` as one,
refused it as unknown, and the Bot never started. A model's name now carries a provider only when it
begins with the chosen provider's own, as in `anthropic:claude-sonnet-4-5`.

### The Langroid Bot starts on an Anthropic key

Picked with an Anthropic key, the Langroid Bot exited on startup asking for an OpenAI key. It names
a model from any provider but OpenAI through litellm, which its image did not install, and Langroid
builds an OpenAI client for such a model all the same, from the `OPENAI_API_KEY` Compose writes
empty when the choice was not OpenAI. The image now installs Langroid's litellm extra and an empty
OpenAI key is treated as none, so the Bot starts and answers with the Anthropic model chosen.

### The AG2 Bot answers on an Anthropic key

The AG2 Bot built an OpenAI client whatever the setup screen chose, and read `BOT_MODEL` but never
`BOT_PROVIDER`. Picked with an Anthropic key, every run failed asking for an OpenAI key, because
Compose writes that one empty when the choice was Anthropic. It now reaches Anthropic through AG2's
own Anthropic client when that is the provider chosen, and OpenAI or an OpenAI-compatible endpoint
as before otherwise.

### The Microsoft Agent Framework Bot starts on an Anthropic key

The Microsoft Agent Framework Bot built an OpenAI client whatever the setup screen chose, and read
`BOT_MODEL` but never `BOT_PROVIDER`. Picked with an Anthropic key, it exited on startup asking for
an OpenAI key, because Compose writes that one empty when the choice was Anthropic. It now reaches
Anthropic through Agent Framework's own Anthropic client when that is the provider chosen, and
OpenAI or an OpenAI-compatible endpoint as before otherwise.

## 0.0.13

### Fresh desktop setup installs its runtime before sign-in

Desktop setup installs local software before asking for an AI connection. Fresh Mac Podman
installations no longer duplicate stack port bindings. The shared installer downloads verified
prebuilt Bun binaries without developer tools; Linux setup also installs its native Podman runtime
and certificate bundle. (#604)

### Ctrl+B shows and hides the sidebar on a layout that does not write Latin letters

The sidebar toggle's tooltip names Ctrl+B, or ⌘B on a Mac, and the shortcut was recognised by the
character the key writes. On a Russian or Greek layout the B key writes "и" or "β", so the shortcut
did nothing there. It is now read the way the app's own shortcuts read it since Shift+N was fixed
for the same layouts: from the physical key when the layout writes a character outside ASCII there.

### Scrolling a Bot's browser no longer scrolls or zooms the page around it

While somebody drives a Bot's browser, a turn of the mouse wheel over its screen is sent to it, and
the screen was meant to keep the wheel from also acting on the app. React attaches its wheel handler
as a passive listener, which a browser does not allow to do that, so the wheel scrolled the frame
holding the Bot's screen along with the Bot's page, and Ctrl with the wheel zoomed the app. The
wheel is now handled by a listener that can hold it, so it reaches only the Bot's browser.

### Typing into a Bot's browser no longer triggers the app's own shortcuts

While somebody drives a Bot's browser, every keystroke is sent to it. The app's shortcuts listen for
keystrokes too, and they heard each one first, so typing a capital N into the Bot's browser, as in
"New York", started a new chat and took the person away from the Bot mid-word, and Ctrl+B there
also showed or hid the sidebar. A keystroke sent to the Bot's browser now reaches only the Bot's
browser. Escape still closes the view, and the paste shortcut still pastes.

### The Python LangGraph Bot on Anthropic answers after a skill was picked

A skill somebody picks reaches the Bot as a system message just ahead of their message, and it
stays in the conversation. Anthropic takes one system prompt, and its LangChain integration refuses
a system message that comes after a turn of the conversation, so with `BOT_PROVIDER=anthropic`
every run in that conversation failed from then on, before the model was asked. On Anthropic the
Python LangGraph Bot now puts every system message ahead of the conversation, in the order given,
where the integration joins them into its one prompt. Runs on OpenAI and Gemini are unchanged.

### The LangGraph Bot answers on Anthropic and Gemini

With `BOT_PROVIDER=anthropic` or `BOT_PROVIDER=google`, the LangGraph Bot answered nothing: every run
ended in an error before the model was asked. Those two providers take one system prompt, at the top,
and the Bot handed its model several: its own guidance, the context the app sends, and the
coworker's standing role, which the server puts at the head of every run. The provider's LangChain
integration refused the second one. On those two providers the Bot now folds them into one system
prompt, in the same order, and a skill picked for a message joins it. Runs on OpenAI are unchanged.

### The proof-of-concept Bot reads a model name set with whitespace around it

A `BOT_MODEL` carrying a leading space reached this Bot as it was written. Its startup check refuses
`gpt-5.6-*`, which rejects function tools on the API this Bot speaks, and that check matches from the
start of the name, so a padded one walked past it: the Bot started, reported healthy, and answered
nothing at all on the first turn that used a tool. An empty value was read the same way and asked the
provider for a model with no name. Both now fall back to the default, and the name is used trimmed.
`.env` was never a route to this — Compose, Bun and the desktop shell each strip the value first — so
it reached only deployments that set the variable directly, such as a Kubernetes manifest or
`docker run -e`.

### Pasting into a Bot's browser works on a layout that does not write Latin letters

While somebody drives a Bot's browser, Ctrl+V or Cmd+V is left to the local page so its paste event
can send the clipboard text across. The shortcut was recognised by the character the key writes,
and on a Russian or Greek layout the V key writes "м" or "ω", so the keystroke went to the Bot's
browser instead and nothing was pasted. The V is now read the way the app's own shortcuts read it
since Shift+N was fixed for the same layouts: from the physical key when the layout writes a
character outside ASCII there.

### Reading a large file from Google Drive no longer downloads all of it

`read_file_content` shows a Bot at most the first 20,000 characters of a file, but it downloaded the
whole file and held it in memory before cutting it. A 200 MB text file raised the server's memory by
more than 600 MB for one call, on the process that serves everybody else. The connector now stops
reading once it has more than it can show and cancels the rest of the download. What the Bot is shown
is unchanged, except that the note on a cut file no longer gives the file's full length, which is no
longer known.

### A Bot reads the text an MCP server returns as an embedded resource

A tool result can carry an embedded resource, and a text resource holds content, such as a file the
server read. The MCP connector passed text parts to the Bot and named every other part, so a text
resource reached the model as `[resource]` and its contents were dropped. GitHub's MCP server answers
`get_file_contents` for a text file this way: the Bot was told the download worked and never saw the
file. The text of an embedded resource is now passed on like a text part. A resource that carries
bytes is still named.

### The Google Drive connector reaches files in shared drives

Drive leaves shared drive items out of any `files.get` or `files.list` request that does not say it
supports shared drives, and none of the connector's requests said so. A document the person could
open in a shared drive was "File not found" to `get_file_metadata` and `read_file_content`, and never
appeared in `search_files` or `list_recent_files`. Those requests now say they support shared drives,
and the listings ask for shared drive items. Listings keep Drive's default `user` scope rather than
searching every shared drive.

### Google Drive search and recent files leave out what is in the trash

Drive's `files.list` returns trashed files unless the query excludes them, and neither `search_files`
nor `list_recent_files` did. A document somebody had thrown away came back to the Bot as a match or
as a recently changed file, with nothing in its line to say it was in the trash, so the Bot could
answer from it as though it were current. Both now ask Drive to leave the trash out. Reading a file by its
id is unchanged.

### New conversations are still named once some older ones could not be

Every pass of the job that names conversations offered at most twenty of those still without a name.
A conversation it had tried and could not name, for example because the model answered with no text
or the conversation opened with only an attachment, keeps no name, so it stayed among those twenty
and took a place on every pass, although offering it again did nothing. Once enough of them had built
up, a new conversation could miss out on every pass and keep showing its plain name in the sidebar.
A pass now skips any conversation that the job already holds work for, so new ones get a place. One
it could not name is still tried again later, as before.

### An offboarding one app refuses still records the apps that answered

Removing somebody withdraws each brokered account they connected. When the broker refused one of
those apps, the whole act stopped before anything was recorded: apps already withdrawn at Composio
kept their `composio_connections` row and left nothing on the trail saying the account had ended,
and the retry that #574 made the recovery then asked again, was told there was nothing to withdraw,
and wrote `vendorRevocationRequested: false` about a withdrawal this deployment had asked for and
got. Each app is now asked, recorded with the answer it actually gave and its row removed, and only
the apps that were refused are left standing for the retry. The act still fails and still answers
500, so a refusal is as loud as it was.

### Paging the audit trail no longer skips rows written in the same millisecond

`GET /api/admin/audit-events` hands out a `nextCursor` built from the last row's timestamp, which the
server read at millisecond precision while PostgreSQL keeps microseconds. The cursor therefore named a
moment just before that row, and the rows the next page should have started with, written earlier in
the same millisecond, were on no page at all. Anything that walked the trail page by page could miss
them without any sign of it. The cursor now carries the row's full timestamp. A cursor issued before
this change still reads.

### The New chat shortcut works on a Russian or Greek keyboard layout

Settings lists New chat as Shift+N, and the app matched the character the keystroke wrote. A layout
that writes another script has no key that writes an N: Shift and the N key write "Т" on Russian and
"Ν" on Greek, so the shortcut never fired there. When the character is not ASCII, the app now reads
the physical key instead. A layout that writes Latin letters, such as Dvorak, still goes by the letter.

### Enter that confirms a typed character no longer saves a name, a rule or a wizard step

Japanese, Chinese and Korean are typed through an input method, where Enter confirms the character
being built. In three fields that Enter also acted: editing a coworker's name or title saved it with
the character still unconfirmed, the new-coworker wizard moved on to its next step, and a boundary
rule was saved into the policy in force. Those fields now wait for the character, the way the chat
composer already does, and an ordinary Enter works as before.

### A built-in coworker can be edited where the deployment's own Bot is on localhost

A coworker created as Built in is stored pointing at the managed Bot's address. Editing its name,
title, role or visibility sent that address back as though somebody had typed it, and the server
checks an endpoint it is sent the way it checks a person's. `scripts/start.sh` puts the managed Bot on
`http://localhost:4201/ag-ui`, which that check refuses unless private hosts are opened, so every edit
failed with "That address is inside this deployment's own network, so an agent may not live there."
The dialog now leaves a built-in coworker's address where it is stored. A coworker somebody hosts
still sends its own endpoint, as before.

### A long page's text is cut between characters, not through one

A navigation hands the Bot the first 6000 UTF-16 code units of the page's readable text. When that
limit fell between the two halves of an emoji, the Bot was handed text ending on half a character,
which reads as U+FFFD: a broken character that is not on the page. It now stops one code unit short
in that case, which is what a control's name and value in a page snapshot already did.

### Tool selection reads a skill choice the model wrapped in a code fence

Before a run, the deployment's model picks which of a Bot's skills the message needs, so a Bot holding
many tools is offered only the relevant ones. The request asks for bare JSON, but an endpoint that
ignores `response_format`, as Anthropic's OpenAI-compatible one does, lets the model fence the object
or lead with a sentence. Every such answer read as no answer, so the Bot was offered every tool it
holds and the audit row said `unavailable`. The object is now read out of the answer, the way the
router already reads its own. A bare JSON answer is read as before.

### A long message reaches the coworker it is for, and is recorded

A message over 10,000 characters, such as a pasted email thread or log, was refused by the router
since it started capping the text it reads. The home composer carries on past a routing that fails,
so the message went to the default coworker rather than the one it is for, and a coworker chosen with
`@` or from the To: field started with no `channel.routed` row. The app now asks the router about the
message's opening, and the whole message still goes to the coworker. Shorter messages route as
before.

### Removing somebody is recorded even when retiring what they owned fails

Removing somebody denies their access and ends their sessions, then retires the credentials and
brokered connections they had granted this deployment. When that second half failed — a vault or
Composio not answering — the removal was already committed but nothing was written to the audit trail,
and removing them a second time reported success without retrying it, leaving those connections
standing. The removal is now recorded as soon as it takes effect, and removing somebody already
removed finishes the retirement that failed.

### Removing a connector takes its grants with it

A grant naming a connector's tool outlived the connector. Removing an app revoked every credential
and every brokered account and deleted the app itself, and left the grant rows behind, naming a
server that no longer existed. Nothing showed them: the page that reports grants a connector no
longer advertises reads them off the connector's own row, and there was none. Adding the same app
back — which mints the same id, and so the same tool names — put every action it had back on every
Bot that used to hold it, with nobody granting anything and no row in the trail saying a grant had
been made. An app's grants are now removed in the same step as the app, the removal records which
grants it released and from which Bots, and a migration drops the grants earlier removals left
behind. Grants for other connectors, and skill grants, are untouched.

### A vendor that broke no longer reads as a refusal to a Bot running its own loop

When a Bot that calls tools back from its own process, such as the LangGraph Bots, called a tool
whose vendor failed, or hit a fault in this deployment, the answer began "Refused." like a boundary
holding. The conversation drew it as blocked and the model read it as not allowed, while the audit
trail recorded a failed call. Only a refusal is marked now. A vendor that broke reads "That tool could
not be called: …", the way it already did for a Bot running here, and a refusal reads as before.

### A Bot running its own loop is told a vendor's error is the vendor's

A vendor that says no by answering with an error, the way an MCP server refuses a call, reached a Bot
running here as "The vendor reported an error: …", and reached a Bot calling tools back from its own
process, such as the LangGraph Bots, as the bare sentence. Those Bots pass the answer on as they
receive it, so their model read something like Google's "The caller does not have permission" as an
ordinary result, and could tell the person they had no access rather than that the vendor had refused.
Both kinds of Bot are now told the same thing. A result that is not an error, and this deployment's
own refusals, read as before.

### A long Composio result or failure is cut between characters, not through an emoji

A Composio action's answer over 20,000 characters, and a failure sentence as long, were cut by UTF-16
code unit. When the cut landed inside an emoji or any other character outside the Basic Multilingual
Plane, the text handed to the model ended on half of it: a lone surrogate that JSON carries as a bare
`\ud83d` and UTF-8 turns into a replacement character. The cut now stops one unit short in that case,
the way the MCP and built-in transports' cuts already do. Anything that fits is untouched, and the
note saying the answer was cut reads as before.

## 0.0.12

### A deployment can broker its Bots into a few hundred apps through Composio

Composio holds a person's connections to a few hundred SaaS apps behind one account. A deployment
that sets `COMPOSIO_API_KEY` now has that broker: each person connects their own accounts, a Bot is
granted an app's tools the way it is granted any other, and every call is decided and recorded
through the gateway like the rest. Unset, there is nothing to connect, nothing to grant and no
Composio tool for a Bot to call, and the Plugins page says so under **More apps** rather than
pretending otherwise. See [docs/plugins/composio.md](docs/plugins/composio.md).

### A skill's grants are removed when it is uninstalled

Uninstalling a skill deleted the skill but left its tool grants, which are keyed by its slug. A new
skill created under the same slug then inherited them, and was offered on the Bots the old skill had
been granted to with no grant ever made for it. Uninstalling now removes a skill's grants along with
it, in one transaction, and an upgrade drops any grants already left orphaned this way.

### Malformed requests are refused instead of coerced, and a fail-open is closed

A pass across the write and query surface answers a malformed request with a 400 that names the bad
field, rather than coercing it, failing at the store, or letting it through: the plugin server and
tool-call endpoints, the admin people search and credential input, skill tools and grant ids, blank
route ids on routines, host-access, agents and channels, the routing text length, routine dispatch
and page-frame params, and the runtime env, tokens and model content the computer and supervisor
read. The app reads these responses more defensively too, degrading rather than throwing on a shape
it did not expect.

One of these closed a hole rather than tightening an edge: a skill installed with a non-string entry
in its `tools` list had that entry silently dropped, so the skill declared nothing and installed as a
success. It is refused now.

### Naming a conversation asks the endpoint OPENAI_BASE_URL names, not OpenAI

The job that names a conversation sent its request to api.openai.com whatever `OPENAI_BASE_URL` said,
while the Bots, the router and tool selection all used the configured endpoint. A deployment behind a
gateway, a proxy or a local model therefore sent its model key, and the opening of every
conversation, to OpenAI; OpenAI refused the key, so no conversation was ever named. The request now
goes to the same endpoint as every other model call. A deployment that never set `OPENAI_BASE_URL`
behaves as before.

### A Bot's question to a person survives a route that fails

Who "a person" is, is a seam a deployment fills in with its own on-call rota or duty desk. If that
route failed by throwing rather than by returning a refusal — a timeout, a 502, a name that does not
resolve — the error came straight back out of the tool, so the Bot's run ended with nothing said to
the person waiting, and no audit row recorded that the question had reached nobody. The Bot is now
told, in a sentence it can say, that nobody could be asked and that it must not claim otherwise, and
an `agent.escalation_failed` row goes down carrying what the route actually threw. Deployments using
the shipped in-conversation route are unaffected: it cannot fail.

### Resetting a Bot's computer while the Bot is acting signs it out

On a deployment with one shared computer, which is what the published image and the Helm chart run by
default, a reset takes about two seconds to close the browser before it deletes the profile. A Bot
action that arrived in that window started a new browser from the profile about to be deleted, so the
Bot stayed signed in to everything until that browser next closed, while the reset reported success
and the audit trail recorded the saved state as deleted. A Bot's browser is no longer reopened while
it is being closed: the action waits for the reset to finish and starts signed out. Computers the
supervisor makes per Bot were not affected.

### A long control name or value in a page snapshot is cut between characters

The computer's page snapshot keeps the first 200 UTF-16 code units of each control's accessible
name and value. When that limit fell between the two halves of an emoji, the Bot was handed text
ending on half a character, which reads as U+FFFD: a broken character that is not on the page, often
at the end of a message the Bot had just typed into a text box. The cut now stops one code unit
short in that case, the same rule tool results and relayed answers already follow.

### A Bot's shell can no longer read the deployment's keys from a neighbouring process

In the all-in-one image the API and the browser ran under one account, and a Bot's shell — a child
of the browser — could read a same-account process's environment through `/proc`, whatever its own
environment had been scrubbed to. One allowed `computer_run_command` returned `KEY_ENCRYPTION_KEY`,
the session-signing secret and the database password, none of it on the audit trail. The API and its
migrations now run as their own account, so the kernel refuses that read; the browser is handed only
the variables it needs, so its own environment carries none of those keys; and the files under
`/run/s6/container_environment` are closed to the shell. A deployment that runs each Bot in its own
sandboxed computer, as the documentation asks for, was never exposed to this.

## 0.0.11

### The LlamaIndex Bot answers with the model the setup screen chose

The LlamaIndex Bot built an OpenAI client from `BOT_MODEL` and ignored `BOT_PROVIDER`, so it only
worked with an OpenAI model name sent to OpenAI. Picked with an Anthropic key, every run failed with
`Unknown model 'claude-sonnet-4-5'`; picked with an OpenAI-compatible endpoint, every run failed
with `Unknown model` for that endpoint's model, and an OpenAI model name went to api.openai.com
instead of the address given, because the client read `OPENAI_API_BASE` and not the
`OPENAI_BASE_URL` Compose passes. It now reaches the model through LiteLLM as `provider/model`, the
way the Agno Bot does, so all three choices answer. A model LiteLLM does not know is treated as able
to call tools, which the AG-UI workflow requires, and parameters a model does not accept, such as
the temperature LlamaIndex sends to a reasoning model, are dropped rather than refused.

### The Audit page says "not enforced" only under a dry-run refusal that went ahead

On a deployment in `dry-run`, the Audit page printed "dry-run: recorded, not enforced" under every
allowed action, because an allowed action is always carried out, and under a tool call content
inspection had refused, because that row copied `carriedOut: true` from the policy step before the
call was stopped. The line now appears only on a row the policy refused and dry-run let through,
which is the one case it describes. A tool call refused for carrying credential material is now
recorded with `carriedOut: false` in every mode. Rows already written keep their old value, and the
page reads them correctly either way.

### The Routines page says when nothing is there to run them

A routine needs a second process to fire it, and a deployment that never started one looked exactly
like a deployment that had: the routine was stored, its schedule was computed, and the page showed it
waiting with a next run time, right up until nobody's standup notes arrived. Every sweep now records
that it happened, and the page reads that record. Somebody with standing routines and nothing
sweeping is told so — that no worker has ever checked in, or when the last one did — instead of
being shown a page that looks correct. The window is the fifteen minutes a routine's own schedule
already has as its floor, so a gap longer than that is one no routine could have wanted.

### A long tool result or relayed answer is cut between characters, not through an emoji

A tool result over 20,000 characters, and a Bot's answer over 12,000 relayed back through a handoff,
were cut by UTF-16 code unit. When the cut landed inside an emoji or any other character outside the
Basic Multilingual Plane, the text handed to the model ended on half of it: a lone surrogate that
JSON carries as a bare `\ud83d` and UTF-8 turns into a replacement character. The cut now stops one
unit short in that case, the way an attached text file's already did. Anything that fits is
untouched, and the note saying the result was cut reads as before.

### A boundary rule can ask what started a run, not only whose authority it carries

A routine's turn goes through exactly the path a person's chat turn does, as the routine's owner:
their grants, their connections, their thread. That is the right design, and it is also why
`actor.id` cannot tell a scheduled run at three in the morning from the same person typing. The
trail already drew that distinction — `AuditInitiator` is signed into the run assertion and written
onto the row, so an investigator can see a routine caused something. A rule could not ask the same
question.

The policy context now carries `initiator`, with the kind and id the trail already records, so this
is writable:

```
deny: initiator.kind == "routine" && intent == "run_command"
```

A deployment happy for a Bot to run a shell while somebody watches, and not happy for it to do so
unattended, can now say so. The id is there too, so a single routine can be named rather than
scheduled runs as a class. `handoff` is its own kind, for a Bot that hands work to another Bot.

**Nothing is refused that was not refused before.** The field is neutral — `{kind: "person", id: ""}`
— everywhere a person is driving, which is every path that does not carry an initiator today,
including every action on a Bot's computer: those are driven by the browser, so they really are
somebody's session. It is required rather than optional for the reason #115 exists: cel-js throws on
an unbound identifier and a throw fails closed, so a field that were sometimes absent would turn one
rule about routines into a deployment that refused every ordinary click.

Replaying a rule against history reads the initiator off the row when it is there and treats a row
that predates the field, or carries a shape this version does not recognise, as a person.

### The Python LangGraph Bot tells its model why the deployment refused a tool call

When the deployment would not run a tool call from the Python LangGraph Bot — a token it no longer
accepts, one issued to another Bot, or a malformed call — it answered with the status and a reason
under `error`, and the Bot told its model only "Refused. Tool callback returned HTTP 403." The model
could say a call was refused but not why, and could not correct a call the deployment had named as
malformed. The reason now follows the status, the way the TypeScript LangGraph Bot already passes it
on. A refusal with no readable reason reads exactly as before.

### A tool argument that starts with "Basic" or "Bearer" is no longer refused as a credential

Content inspection read any MCP tool argument whose first word was "basic" or "bearer", in any case,
as an authorization header. A Bot searching Drive for "Basic onboarding checklist", or posting
"Bearer of bad news" to a channel, was refused because its arguments "contain credential material".
Those words are now refused only when what follows them is shaped like a credential: base64 that
decodes to `user:password` after `Basic`, and a token of at least 16 characters with a digit,
punctuation or mixed case after `Bearer`. A shorter bearer token, or a Basic value that does not
decode to `user:password`, is no longer caught by this pattern; the same value under an
`authorization` field is still refused by name.

## 0.0.10

### The LangGraph Bot says a refused tool call was refused, not that it found nothing

When the deployment would not run a tool call from the LangGraph Bot — a token it no longer accepts,
or one issued to another Bot — it answered 401 or 403 with a reason and no result, and the Bot told
its model "The tool returned nothing." The model then told the person nothing was found. The Bot now
tells its model the call was refused, with the status and the deployment's reason, the way the
Python LangGraph Bot already does, and the transcript draws it as a refusal. A tool that answered is
passed on exactly as before.

### Revoking a grant with a blank ref or Bot is refused instead of reported as done

`DELETE /api/plugins/grants` checked its query params with truthiness, and a query param is
always a string: `?ref=%20%20` is truthy, so it skipped the 400, deleted zero rows by exact
match, still wrote a `plugin_revoked` audit row naming whitespace, and answered `ok:true`. The
`POST` twin already required trimmed non-empty strings. `DELETE` requires the same now and acts
on the trimmed values, so a blank ref or Bot is a 400 with the same message, no delete, and no
audit row.

### The Bot in the box and the LangGraph Bot read a message that has a file attached

A message with a file attached reached both Bots as `[object Object],[object Object]`, in place of
what the person typed and the file both: they read a message as a string, and one carrying a file is
a list of parts. Each part now reaches the model as what it is — the words, the text of an attached
file, an attached image — and a part neither can read is named rather than dropped.

### A fractional or out-of-range computer setting takes the fallback instead of breaking the boot

`numberFromEnv` accepted anything `Number` called finite and positive, so `PORT=80.5` bound
nothing usable, `PORT=99999` misbound at boot, a fractional timeout fired before any action could
finish, and `COMPUTER_MAX_BROWSERS=2.5` reached eviction math as a fraction — each reading as a
broken computer rather than a mistaken variable. Every reader is a port, a timeout, or a count,
so only whole numbers on sight are values now and anything else takes the documented fallback;
the port additionally keeps its 1–65535 range, the way the supervisor's own port parser already
does. Zero semantics are unchanged: `COMPUTER_BROWSER_IDLE_MS=0` still keeps browsers resident.

### A malformed page size is refused instead of silently coerced

`GET /channels` and `GET /api/admin/people` read `?limit=` with `Number.parseInt`, which
coerces: `?limit=12abc` arrived as 12, `?limit=3.9` as 3, and each answered 200 with a silently
wrong page. Both now share one strict parser with the audit list's rule: absent or blank leaves
the store default alone, a run of digits is clamped into range against the same ceiling the store
enforces, and anything else is a 400 naming the parameter, before the database is reached.

### A skill written with a non-string slug or summary is refused instead of failing the insert

`POST /api/plugins/skills` checked presence with truthiness and then ran the slug regex, which
coerces: `{"slug":123}` tested the string `"123"` and passed validation, and `{"summary":{}}` had
no check at all. Both reached the store, where the insert threw an uncaught error — a 500 for a
caller error. A slug, a title and instructions must be non-empty strings now, the slug pattern is
tested only after that, and a summary must be absent or a string; anything else is a 400 naming
the field, before any refusal check, store write, or audit row.

### More endpoints refuse a malformed request instead of coercing it or failing open

The same treatment reached the rest of the write and query surface: the agent tool-call endpoint's
name and arguments, the policy dry-run and audit-event list limits, a component's publication flag,
the sandboxed-component fields, and a catalogue entry are each checked and answered with a 400 that
names the bad field before the store is touched. The four hand-driven computer gestures — click,
type, key and scroll — validate their own payloads the same way, so a click with no coordinates or a
key with no key is refused rather than sent to the computer as a no-op.

One of these closed a hole rather than tightening an edge. A component's list of decision functions
was filtered to the strings in it, so `{"functions":[123,null,{}]}` became an empty list, the
permission check ran over nothing, and the answer came back `allowed` for functions the caller had in
fact named. The verdict is about the functions named now, or a 400; an absent list still means none.

### Generated interfaces, tables and forms

Generative UI is enabled by default; set `OPENBOT_GENERATIVE_UI=false` or `0` to disable it.
Bots can render A2UI interfaces, compare records in sortable tables, and collect related answers in
a form that waits for submission. LangGraph receives the component schemas needed to draw these
interfaces correctly.

The playground rejects invalid JSON before saving or publishing, confirms successful saves, and
shows published custom components in the administrator's gallery.

### A Bot's computer is rebuilt when it holds a token the deployment has stopped using

A computer checks every caller against the `COMPUTER_TOKEN` it was created with, and holds that one
for the life of the container. The shell mints the generated secrets once per deployment and does
not rotate them, precisely because a computer outlives a restart, so ordinarily there is nothing
here to go wrong. Setting a machine up again from nothing is the occasion where the token really
does change: the credential store is emptied, a new one is minted, compose rebuilds everything it
owns with it, and the computers, which the supervisor makes rather than compose, survive holding the
old one.

Everything then refuses, and nothing says why. The gateway allows the action and the trail records it
as carried out, the computer answers 401, and the screen says "Not authorised" while naming no token
and no container. Measured on a first run of v0.0.9 against a computer made by the install before it,
five days earlier: every page the Bot tried to open, and the live screen beside it, failed that way.

The supervisor now replaces a computer whose token is not the one it is handing out, the same way it
already replaces one built from an older image, keeping the profile and workspace volumes so the Bot
comes back with its logins and its files. A deployment that sets no token is left alone, because a
computer with no door on it is a choice the environment made rather than a mismatch to act on.

## 0.0.9

### The People screen keeps a person's last sign-in when their sessions go away

`Last signed in` was `max(sessions.created_at)`, so it disappeared whenever the session rows behind
it did: on sign-out, on expiry, and when an administrator removed somebody. Restoring them did not
bring it back, and the person moved to the bottom of the list as somebody who had never signed in.
The moment of each sign-in is now recorded on the person, so the answer survives all three, and a
removed person's row shows when they were last here instead of leaving it out. Existing deployments
are backfilled from whatever sessions they still hold.

### A message can carry files

Pick them, drag them onto the composer or paste them in: up to eight files on one message, images up
to 8 MiB and text files up to 1 MiB, in the four image formats a model reads (PNG, JPEG, GIF, WebP)
and four text ones (plain text, Markdown, CSV and JSON). A file is uploaded as it is staged rather
than when the message is sent, so the send is immediate and a send that fails keeps what was
attached to it, instead of asking somebody to find eight files again. The bytes live in the
deployment's own database and are served back from the app's own origin, which is also why the type
is decided by reading the file rather than by believing what the browser called it: something that
claims to be text and is not UTF-8 is refused rather than stored and served as accepted text on the
client's word.

What reaches the model is bounded separately from what may be uploaded, because the two limits pay
for different things. An image goes whole. A text file is read up to 120,000 characters, roughly
30,000 tokens, which is one attachment's share of a window that also holds the conversation and up
to seven other files, and the part sent says where it was cut so the model is not left answering
about a file it read only part of. A megabyte of text is therefore stored whole and read as its
first eighth or so, and the person who attached it is not yet told that.

### Unsent attachments have to be swept, or somebody who stages 32 can attach nothing again

A file is stored when it is picked, not when it is sent, so every abandoned draft leaves bytes
behind and nothing in the image reclaims them. The Helm chart runs the sweep hourly and deletes
unsent files older than a day. Any other deployment has to run it:
`bun scripts/cull-staged-attachments.ts` from `/app/server`, one pass then exit, with the retention
window as its one optional argument. Unlike the routines sweep beside it, it needs only
`DATABASE_URL`, so an external cron can run it with one variable set.

This is not only about growth. A person may hold 32 unsent files across all their channels, which is
what bounds a client that ignores the eight-per-message cap, and the refusal on the 33rd tells them
anything still unsent is cleared within a day. That sentence is a promise made on the sweep's
behalf: where nothing runs it, the files are never cleared and anybody who reaches 32 can attach
nothing, in any channel, from then on. At 8 MiB a file, 32 staged files per person is the 256 MiB
to size storage against.

### Fresh desktop installs pin the latest published deployment

The desktop app resolves GitHub's latest published release on first setup and downloads that exact
tag's source and image manifest. It records the version after both downloads finish and reuses it
on subsequent starts, so new installs no longer stay tied to the app's old v0.0.8 default.

### The Bot computer refuses a malformed scroll or live input before the browser sees it

A non-finite wheel delta travelled into Playwright and came back as a 502 that read as a broken
computer, and any JSON object on the live-screen socket fell through to `Input.insertText` or
forwarded wrong-typed coordinates to CDP. Scroll deltas must be finite numbers now, and live
input must match its mouse, wheel, key, or text shape; anything else is a 400 naming the field.

### A non-string plugin grant or tool call is refused before it reaches the store

`POST /api/plugins/grants` and `POST /api/plugins/call` checked presence, not shape, so a JSON
number, object, or whitespace string passed and failed inside the store as a 500. Refs and Bot
ids must be non-empty strings now, and anything else is a 400 naming what is required.

### A fractional or infinite snapshot id is refused as malformed, not stale

A `snapshotId` of `1.5` or `Infinity` passed the acting routes and never matched the stored
integer, so the answer was a 409 stale snapshot and the caller retried a request that was
malformed. Non-integer ids are refused with a 400 naming the ref and its snapshot before any
decision or audit row.

### A `DATABASE_URL` with a port of zero is refused at start-up

`postgres://…:0/…` parsed and booted, and every query then failed against a port nothing listens
on. Ports outside 1-65535 are refused with a sentence naming `DATABASE_URL` before a socket is
ever opened.

### Setup installs the container engine, instead of telling somebody to go and get one

Setup ended at "Install Podman Desktop or Docker Desktop first" on any machine that had neither,
which is every machine this app is for: the step existed with nothing behind it, so the whole install
stopped at a download page. It installs one now, and a Compose with it, because Podman ships no
Compose implementation and a machine with a freshly installed Podman still cannot raise the stack.
Both are pinned to the digest of the release they were tested against and refused if it does not
match, because these are files this app then executes. Only what is missing is added: an engine
somebody already has is theirs, and a Compose that already answers is left alone. Windows installs
unattended; macOS and Linux each raise the platform's own authorization prompt, which is not
something to route around. The two plan sign-ins set the engine up as well, since they run in a
container themselves and previously named an obstacle with no way past it. Every engine command names
a resolved path rather than trusting the PATH this process was started with, so an engine installed a
minute ago can be used by the run that installed it.

### Setup ends with a question the Bot has to answer

Every step before the last one proves that something started, which is not the same as proving the
answers work. A refused key, a lapsed plan or a model the account cannot use each give a stack that
comes up clean and a Bot that cannot answer, and handing over at that point means somebody finds out
later, inside the product, with no idea which of their answers caused it. Setup now ends on a
question with one checkable answer and waits for it. A run that produces no text is a failure here
rather than an empty answer, because the framework catches its own 401 and logs it, leaving the whole
of a refusal in the container's log and nowhere else. The sentence on screen is OpenBot's own and
names the choice to change, with the harness's log behind a disclosure for the developer half.

### A subscription picks the Bot that can spend it

A plan is not a key, and only one Bot speaks each vendor's subscription. Signing in to a Claude plan
and keeping the default Bot gave a stack that came up clean and a Bot whose log read "Missing
credentials. Please pass an `api_key`", after two screens the person had answered correctly and with
no way to know which answer to change. A plan now re-points the Bot, and the model screen says which
Bot that will be while there is still a screen to say it on. A signed-in ChatGPT plan gets the Codex
model, because a plan token is a bearer for one address that langchain-openai pins on purpose and
cannot be reached by pointing `OPENAI_BASE_URL` at it. The vendor's own token store is kept beside
the `.env` as an owner-only file and mounted into the harness, so the renewals the provider makes
outlast the container: the access token on its own expires within the hour and nothing can renew it,
which would give a Bot that works in the morning and fails after lunch. The window also has an Edit
menu now, so the shortcut works on the screen whose own instruction is "paste the code it shows you";
macOS routes the clipboard through the menu bar, and a window without one has no Paste.

### Signing in to CopilotKit from the window works

The sign-in that creates a key for somebody had never been run end to end, and it failed four times
in a row, each time silently or with a message that named nothing. The session is called `cliToken`,
not `token`, so the first exchange failed with "error decoding response body" and no way to tell
which field or which endpoint; a failure carries the response now, masked, because the one that
diagnosed this also carried a live session token. Project ids are numbers, and requiring a string
dropped every project, so the screen told somebody with ten of them that the account had none: an
empty list and an unreadable one are told apart now, because one of them is a lie a person cannot
argue with. The keys endpoint declares `project_id` as a number with no coercion, so the string "7"
came back as a validation error on the last step of the flow. And the project tiles drew as blank
white rectangles, because the tile rule overrode the background to white and not the colour, asking
somebody to choose between six empty boxes. The sign-in address is kept on screen the way the plan
sign-ins keep theirs, for the machine whose browser is not the one in front of the person.

### An endpoint that needs no key can be connected

The compatible row names Ollama and vLLM in its own summary and then refused to continue without an
API key. Neither has one, so the two examples the screen offers by name were the two it would not
accept, and the way out was to invent a key and hope the endpoint ignored it. An address and a model
name are what that row needs. Both bundled Bots refused to start without `OPENAI_API_KEY` as well, so
fixing the screen alone would have given two dead containers complaining about a key that person's
server does not have: a base URL is a model and its key belongs to it, so a key is now required only
when nothing else names the endpoint, and plain OpenAI still refuses without one. Because a
deployment pulls the image the release pinned, and an image published before the Bots learned this
still refuses, a placeholder string is sent to an endpoint that reads no key. Ollama, vLLM, LM Studio
and llama.cpp all ignore the value. It is written in plain sight rather than put in the machine's
credential store, because it is not a credential, and a key somebody actually typed is used
unchanged. The model name reaches the bundled Bot too, which reads `AGENT_BOT_MODEL` and had been
left on a pin chosen for OpenAI's own catalogue.

### A model name no longer outlives the answer that chose it

The compatible row is the only one that names a model, and switching away from it kept the name.
Answering with an OpenAI key after trying a local endpoint left `BOT_MODEL=local-model`, so the Bot
asked OpenAI for a model only that person's own server has, and the last screen said "That account
cannot use the model that was chosen" about a model this run never chose. The name is removed rather
than emptied, so the compose default applies, and taken out of the file as well, because the writer
keeps the lines it did not write and that is what let it survive.

### Credentials go to the machine's own credential store, not the `.env`

The `.env` is a settings file, and a settings file is something somebody opens, reads out to support
or pastes into a chat. A model key, a plan token and the tokens these services prove themselves to
each other with are not settings. They go to the login Keychain on macOS, to DPAPI on Windows
encrypted to the signed-in user, and on Linux to an owner-only file, which is said out loud rather
than dressed up: no desktop Linux install can be assumed to be running a Secret Service daemon, and
refusing to save a credential because gnome-keyring is missing would fail more people than it
protects. The value never goes on a command line on any of them, since ps is readable by every
process the person runs. macOS goes through the Keychain itself rather than the `security` command,
whose password prompt truncates at 128 bytes with no error and an exit status of zero: an OpenAI
project key is 164 characters, so every one of them was stored cut short and read back cut short on
the next run, while the run that saved it worked fine. From the store the credentials reach the
containers and the host processes as environment, which compose resolves before it reads the `.env`,
so a secret arrives at exactly the services that declare it and is written down nowhere. What an
earlier version already wrote in plaintext is moved and then purged, or the change would have bought
nothing for anybody who already had OpenBot.

### The credential store is asked once per run, not once per screen

Four Keychain dialogs every time the setup screen mounted, each needing a click before the window
would go on, and four more for navigating between setup and OpenBot. macOS authorizes every
individual read of a stored password unless the application is signed with an identity the item's ACL
already trusts; a development build is re-signed on every compile, so its ACL never matches, and the
wizard reads four secrets to arrive filled in. The store is asked once per name per process now and
the answer is held in memory, absence included, or a machine with nothing stored is asked on every
mount for something that was never there. Writes go through the same memory and forgetting clears it,
so the two cannot disagree. This does not remove the prompts on a first run, and nothing in this
process can: that decision belongs to the operating system and to the signature.

### Stop stops the Bot that was picked, and the next Start no longer refuses because of it

Compose only acts on a profiled service when the profile is named, so Stop left the one container the
person actually chose running on their laptop after they had stopped the app, still holding its port.
The next Start then refused, saying something was already listening on 4206, about a container
OpenBot itself had started, which the person never saw and could not find, and there was no way
forward from that screen. A port this deployment already publishes is not a stranger on the port, so
the check reclaims our own and keeps its teeth for somebody else's.

### Stop stops the host processes on Windows

Measured on Windows Server 2022: Stop took the containers down, reported success, and left the server
answering on 3001, the routines worker up, and both halves of the app answering on 3010. Only the
containers had gone. The handles a window holds cover what that window started and die with it, so a
window stopping a stack an earlier one started held nothing, and the Windows arm returned success
with a comment saying the host processes end with the session. They do not. The pids are written
beside the logs when the processes start and Stop reads them, ending each process together with its
children, since `bun run serve` starts the real server as a grandchild. A sweep of the ports this
deployment publishes stays as a second pass for a stack whose pid file is gone. Separately, a
byte-order mark in front of `package.json`, which `Set-Content -Encoding UTF8` writes freely, made
the manifest unreadable and was reported as "the deployment is older than this version of OpenBot",
sending somebody looking for a newer installer over three bytes.

### The installed app is served without a development server

"Show OpenBot" did nothing on a machine where the stack was up. The window said OpenBot was running,
the button was there, and clicking it had no effect at all. The app host process was dead: it was
started through `vite preview` under `bun --bun`, and Vite's proxy calls `socket.destroySoon()` when
an upstream response ends, which bun's sockets do not implement, so the process died with a TypeError
on the first call the app made. It served its page, exited, and nothing listened on 3010 from then
on, while the shell went on reporting a stack that was up, because the containers were. The app is
served by a small server of its own now: a directory and one forwarded prefix, which is all an
install needs, with no Node and no Vite at runtime. The websocket upgrade the live screen needs is
forwarded rather than answered with HTML, a miss under `/assets` is a 404 rather than the page, and
paths are confined to the directory, since the deployment's `.env` sits two levels above it. The
button also shows what it was told: the call behind it already answered "OpenBot is not answering on
port 3010 yet, so there is nothing to show", and the click handler threw that sentence away, which is
why a dead process looked like a dead button.

### A conversation whose history this deployment cannot reach says so

Clicking a conversation in the rail drew the coworker's name and then nothing at all. The rail comes
from OpenBot's own database, so a channel is listed whatever the history store says, while the
messages live in the Intelligence project: pointing a deployment at a different project leaves the
platform answering `THREAD_NOT_FOUND`. That 404 is deliberately read as "no history" and has to stay
that way, because a thread id is minted before the thread exists, so a brand-new conversation 404s as
its normal opening move, and widening it would tell somebody their conversation was gone and invite
them to start it over. The two are told apart by `lastMessageAt`, which is set only once something
has been said: a conversation with none is genuinely new and silence is correct, while one that has
been spoken in and comes back empty has a history this deployment cannot reach. That one now says so,
in the notice slot beside the existing explanations for a deleted coworker and for turns that could
not be parsed.

### `bun run dev` no longer starts a routines worker that cannot start

`bun run dev` fanned out across every workspace, and one of them is the routines worker. That worker
is handed `DATABASE_URL`, `SERVER_INTERNAL_URL` and `WORKER_SHARED_SECRET` by `scripts/start.sh` and
by nothing else, so the copy this command started read none of them and threw at boot on every run,
printing a stack trace in between the app's output and the server's. It has never started
successfully. The command now starts the app and the server, which is what `README.md` and
`docs/development.md` already say it does. Routines are unaffected: `scripts/start.sh` starts the
worker exactly as before, and on Kubernetes the CronJob does.

### Double-clicking works while a person is driving a Bot's browser

A double click was sent to the Bot's browser as two separate first clicks, because every press said
it was the first one. Chrome fires `dblclick` on the page only when the second press says it is the
second, so the page never saw one at all and `event.detail` was always 1. Opening a row in a table,
expanding a node in a tree and double-clicking a word to select it were all things a person holding
the wheel simply could not do, with nothing on screen to say why — the clicks landed, they just each
counted as the first. The count the person's own browser worked out is now the one that is sent, so a
double click is a double click and a single one is unchanged.

### Pressing Enter works while a person is driving a Bot's browser

Taking the wheel of a Bot's browser is mostly for the sign-in it cannot do itself, and Enter is how a
sign-in ends. Every keystroke reached the page, and Enter reached it as a key press that produces no
character — which Chrome delivers to the page's own listeners and then does nothing further with. So
the form did not submit, a new line in a text box did not start, and a button somebody had tabbed to
was not pressed, while anything on the page listening for the key saw it arrive. There was nothing on
screen to explain it: the keystroke was not refused, it simply had no effect, and the way out was to
click the submit button instead. Enter now carries the carriage return a keyboard sends, which is
what makes Chrome carry out what the key means. Measured against Chromium 151: every other editing
key — Backspace, Delete, Tab, Home, End and the arrows — already did what it meant and is unchanged,
and a single-line field still holds exactly what was typed into it.

### A half-ticked box is no longer described to a Bot as ticked

The snapshot a Bot reads before it acts on a page says whether each box is ticked, and Playwright
writes that as `[checked]` for one that is and `[checked=mixed]` for one that is neither — which is
what the "select all" above a partly-ticked list carries. The parser treated any value other than
the string `false` as ticked, and `mixed` is one, so a half-ticked box was reported as done. A Bot
asked to select everything read it as already selected, clicked nothing, and said the rows were
chosen when most of them were not. `mixed` is now reported as not ticked, which is both the true
half of a yes-or-no answer and the one that gets the right action: clicking a half-ticked box ticks
it. An ordinary tick and an ordinary empty box are unchanged.

### A Bot cannot end its turn by asking a person nothing

`ask_person` is how a Bot stops and puts something to a person instead of guessing, and a call with
no question in it was already meant to come back as a sentence telling it to say what it needs. That
only happened when the field was missing altogether. A question that was present and empty was
carried out: the Bot was told its question had been put to somebody, its turn ended there, and the
trail took an escalation row with nothing in its question — the row an administrator counts these by,
saying a person was asked something that was never said. On a deployment whose escalation route is a
duty desk rather than the person already in the conversation, it is a page to somebody with no
question on it. A blank question is now refused with the sentence that was already written for it,
and a question typed with room around it is recorded as the question rather than as the spacing.

### A routine scheduled for Sunday says Sundays, whichever number it was written with

Crontab has always let Sunday be either 0 or 7, the scheduler here takes both, and a routine written
with 7 is stored and fires on Sunday like any other. Only the 0 spelling was recognised by the
sentence the Routines page draws and the Bot reads back, so a working weekend routine appeared on
that page as `0 9 * * 7` while its neighbour said "Sundays at 09:00" — the same schedule, described
two ways, with the raw one looking like something had gone wrong. Both spellings now read as Sunday,
and a list that names the day under both of its numbers says it once.

### A tenant package's theme may carry a comment

A package's `theme.css` is checked at start-up against what it is allowed to define: the `:root` and
`.dark` blocks, the approved variables, no imports and no URLs. A CSS comment defines none of those
and was being read as though it did. One above the blocks — the line a hand-written stylesheet opens
with, saying whose brand it is and where the colours came from — was left over once the blocks were
set aside and refused as a second selector; one inside a block was split on the semicolons around it
and refused as a variable name, with the comment quoted back as the name it was not. Because the
package is read while the deployment starts, that was not a warning: the deployment did not come up,
over a comment, saying nothing about comments. Comments are now taken out before the file is read as
definitions, which also closes a comment wedged into the middle of `url(` as a way past the rule
above it.

### Test connection stops reading once it has seen the agent answer

The button that checks an agent before it is registered sends it a real run and reads what comes
back, needing only the opening of the stream to tell an AG-UI agent from a web server that happens to
be reachable. It was reading the whole reply first and applying that limit afterwards, so the check
took as long as the agent's run did. An agent that streams for more than fifteen seconds — a Bot
working through a document, a model answering slowly — was given up on mid-answer and reported as
`The agent started answering and the connection broke`, about a connection that had not broken and an
agent that had answered correctly in its first two events. It now reads the opening it needs, closes
the connection, and answers in the time the agent took to start rather than the time it took to
finish.

### A key pasted with a line break in it is now refused, instead of reported as an unreachable agent

The box that holds an agent's key takes whatever is pasted into it, and what comes off a clipboard is
not always what was on the screen: a long key copied out of a wrapped terminal line brings the wrap
with it, and a hyphen copied out of a document has often been turned into an en dash on the way.
Neither can be sent as an HTTP header — the runtime refuses the value outright — and neither was
being looked at. On Test connection that refusal surfaced as "This server could not reach that
address", with a suggestion about tunnels and firewalls, about an agent that was running perfectly
well and had never been dialled. Stored on the Bot it was quieter and worse: the form said saved, and
every turn that Bot took afterwards failed on a value nothing on screen said anything about. Both
places now check the value before accepting it and say which kind of character is in the way. The
character is named; the key never is.

### A deployment directory pasted with a stray space goes where it says

The desktop setup screen asks where OpenBot should live, enables Start once that box is not blank
after trimming, and then sent the untrimmed string — the same trap the API URL, the gateway URL, the
intelligence key and the model key were taken out of, and this is the one of the five that is a
place on disk rather than a credential. A path copied with the space the selection picked up, or
with the newline a copied line carries, was used whole. A trailing space made a second directory
beside the one everything else means: the tray's Stop and the next launch both ask for the default
path, which has no space in it, so a person was left with a deployment nothing on screen could
reach. A leading space was worse, because a path starting with a space does not start with a
separator — it stopped being absolute, and the deployment was laid out relative to wherever the
window happened to be running from. The path is trimmed at both ends now. Spaces inside it are part
of a directory's name and are left alone.

### The desktop app notices a busy port whichever loopback holds it

The shell refuses to start when something already holds port 3001 or 3010, because otherwise the
readiness check that follows is answered by a server it never started: everything reads green and
none of it is yours. That readiness check asks both loopback addresses on purpose, since a process
binds whichever one its runtime resolved `localhost` to — Node picks `::1`, Bun picks `127.0.0.1` —
so an answer at either counts. The refusal in front of it asked only `127.0.0.1`, which meant a port
held on `::1` alone was reported free and the start went ahead into it. Both addresses are asked
now, so the two agree on what "in use" means and the person is told which port is taken and what
OpenBot wanted it for.

### A request for a secret no longer follows a Bot into tomorrow's conversations

An unanswered ask to take the wheel stops being shown after ten minutes, because control belongs to a
Bot's computer rather than to a conversation. The other prompt on that computer, the masked box a Bot
opens when it needs one value it must not be told, was never given the same treatment: it sat there
indefinitely, so every later conversation with that Bot was flagged as needing a person and showed a
request for a password, captioned with a label written for whoever asked half a day earlier. It now
expires on the same ten-minute window, and stops being answerable at the moment it stops being shown,
so a value typed into a box left open in an old tab is refused rather than sent to a page whose run
has ended. A request inside the window is unchanged, and a person actually holding the wheel is still
never timed out.

### `COMPUTER_BROWSER_IDLE_MS=0` now keeps browsers resident, as it says it does

Zero is the documented way to switch off the sweep that closes a Bot's browser after it has sat
untouched, and the sweep itself reads a timeout of zero as being switched off. The value never got
that far. It was read the way the cap on running browsers is, where zero would close every browser
the moment it opened and so has to be refused, and an operator who typed zero got the thirty-minute
default handed back instead. Their browsers went on being closed, which is a Bot signed out of a site
that only issues session cookies and a cold Chromium on its next turn. Zero is now kept for this one
setting. A blank variable, which is what an unset variable declared in a compose file arrives as, is
still not zero: it means "not set" and takes the default, as do a negative and anything that is not a
number.

### A flag or a family emoji in a channel preview is no longer cut in half

The one line a roster draws is cut to a cap, and the cut walked code points -- right for a plain
emoji, wrong for every emoji built out of more than one. A flag is two regional indicators, a family
is three people joined by zero-width joiners, a thumbs-up with a skin tone is the thumb plus a
modifier, and a keycap is a digit plus a variation selector plus an enclosing mark. Landing the cut
inside any of those left a boxed letter, a dangling joiner or a bare digit in the sidebar, in the
generated channel title, and in the excerpt the titler is shown. The cut is now taken between
grapheme clusters, so what a person sees as one character is kept or dropped whole. Plain text is
cut in exactly the same place as before.

### A scroll with an unusable `deltaY` is refused, rather than scrolling some other distance

`POST /computers/:botId/scroll` and `POST /computers/:botId/human/scroll` accepted any JSON number
as `deltaY`, and `1e999` is a JSON number: it parses to `Infinity`, passes the `typeof` check, and is
turned back into `null` by the hop to the Bot's computer, which reads the field as absent and scrolls
its own default distance. The caller was answered 200 for a scroll it had not asked for. A `deltaY`
that is not a finite number now answers 400 and the page is not touched, the way the timeout on
`exec` and the coordinates behind a person's click already did.

### An MCP call carrying `x-api-key` is stopped the same as one carrying `api-key`

The check that keeps credentials out of MCP tool arguments compared each argument name against a
list, and `api-key` was on it while `x-api-key` was not -- so the spelling that is more obviously a
credential header was the one that went out. `x-` is the conventional prefix for a non-standard
header and says nothing about the value, so it is now dropped before the comparison. The same pass
adds the spellings of names already on the list that were missing from it: `passwd` and `pwd` for
`password`, `auth_token` and `bearer_token` and `session_token` for `token`, `api_secret` and
`secret_key` and `signing_key` for `secret`, and `ssh_key` for `private_key`. Nothing new counts as
a credential: an argument named `x_axis`, `token_count`, `max_tokens` or `secretary` is passed as
before.

### One command to stop what `start.sh` started

Stopping the local stack meant four commands read off the end of a successful start, and the one
easiest to miss was the one that mattered: a Bot's computer is made by the supervisor rather than by
compose, so `docker compose down` left a Chromium running per Bot. `bash scripts/stop.sh` stops the
app, the routine worker, the API server, the compose services and every Bot computer, in that order,
and is safe to rerun. It kills a port holder only once that process has identified itself as
OpenBot, so an unrelated process on 3010 is named and left alone rather than killed. Nothing is
deleted: the database, the Bots' files and their browser profiles are volumes. `--keep-computers`
leaves the browsers signed in.

### The trail says when an identity provider was added, not only when one was taken away

Whoever holds an identity provider decides who can sign in at all, and the audit trail recorded only
half of that. Removing one through the administration screen was written down; registering one was
not, because registration is the sign-in library's own endpoint and nothing this deployment owns ran
on the way through. The event type for it had been declared and never written. Removing a provider
through the library's endpoint rather than the screen was unrecorded for the same reason. Both are
now written where the deployment already stands in front of those routes to check that the person
asking is an administrator, so a provider appearing or disappearing names itself and whoever did it.

### Two workers on one machine can no longer fire the same routine twice

Every process that claims work from the shared queue named itself after its hostname, and the queue
tells two claimants apart by that name alone. Two processes on one machine therefore had the same
name, so the lease meant nothing between them: one whose lease had lapsed was still told the item was
its own, and both went on to dispatch it. A routine fired that way opens two runs and sends the same
scheduled message twice. Nothing stops two workers running on one machine — the worker binds no port,
and `scripts/start.sh` looks for a process it does not start the way `bun run dev` does. The name now
always carries a random suffix, so a second process is a different claimant. It also keeps the
hostname, so a stuck claim still traces back to the machine holding it, and a blank `HOSTNAME` is no
longer read as a name — which had made every replica in a deployment share one.

### The desktop app writes its `.env` readable only by its owner

The desktop `.env` holds `KEY_ENCRYPTION_KEY` and every minted token, and those are now long-lived:
the first start writes them and every later start reads them back. It was created at the default
umask (`0644`), so on a shared macOS or Linux machine another local user could read the vault key off
disk. The file is now narrowed to `0600` after it is written. Windows has no equivalent mode and its
single-user desktop profile is already the boundary, so the change is Unix-only.

### The desktop app stops adding a banner to `.env` on every start

`env::write` keeps the lines it did not write, and its own header comment is one of them, so each
start preserved the previous banner and appended another. A deployment started fifty times had fifty
copies of "Written by OpenBot Desktop" and fifty blank lines stacked above its settings. The banner
is now recognised and replaced rather than kept, and comments somebody else put in the file are left
alone exactly as before.

### Starting the desktop app again keeps the secrets the first start generated

The shell generated a fresh set of secrets every time Start was pressed, including the
`KEY_ENCRYPTION_KEY` that encrypts the credential vault. The database survives a stop, so the second
session of an installed OpenBot met a vault it could no longer read: every stored credential failed
to decrypt, with an error that named an operation rather than a cause. It also handed the server a
`COMPUTER_TOKEN` that no computer created before the restart holds. The secrets an existing `.env`
already carries are now kept, and only generated when there is nothing usable to keep — a value
published in this repository does not count, and neither does a `KEY_ENCRYPTION_KEY` the server would
refuse to start on.

### The desktop app refuses a deployment download that writes outside its own directory

The shell fetches the release tarball and lays it out under the directory it manages. The check that
kept an entry inside that directory compared paths lexically -- `root.join(path).starts_with(root)`
-- and `Path::starts_with` matches components without resolving `..`, so `app/../../elsewhere`
started with the root and still landed outside it. An entry has to begin with a directory a
deployment wants, which `app` does, so the file filter did not stop it either. Every component of a
path inside the tree is now required to be an ordinary name, and the traversal is refused by name.

### A credential pasted with a stray space into the desktop setup screen now works

The setup screen enables its button on `value.trim() !== ""` and then sends the untrimmed string, so
a key copied from a provider's dashboard with the space the selection picked up arrived intact. The
model key was trimmed on the way into `.env`; the API URL, the gateway URL and the intelligence key
entered on the same screen were not, so Compose passed the space through, the provider rejected the
credential, and the failure the person saw named neither the space nor the field. All four are now
trimmed the same way.

### Example LangGraph and Mastra Bots no longer bind an ephemeral port on empty `PORT=`

An empty `PORT=` in compose or `.env` used to become `NaN` for those two example processes, so they listened on a random port while docs still named 4300/4400. They now use the same `listenPort` helper as `agent-bot`: empty is the documented default, and a prefix typo refuses to start.

### An empty app port is the default, not a random one

`APP_PORT=` and `SERVER_PORT=` in a compose file or leftover `.env` used to become `NaN` for the Vite
dev and preview servers, so the UI bound an ephemeral port while the proxy target was `http://localhost:`.
Both empty values now mean the documented defaults (3010 and 3001), and a non-numeric value refuses to start.

### The trail says what started a run, not only whose authority it had

A routine runs as the person who set it up, and a Bot handing work to another Bot runs as the person
who began the conversation. Both are correct, that is whose grants and whose connections are being
used, and both meant an action taken while somebody slept was written into the audit trail as though
they had taken it themselves. Telling the two apart meant correlating timestamps against
`routine_runs` by hand, and there was nothing at all to correlate a hop against.

Every audit row now also names what caused it: a person, a routine, another Bot handing work on, or
the deployment itself. It travels inside the signed run assertion, so a tool call, a hop, a Bot
stopping to ask its person and a stalled stream all say it, and a Bot cannot relabel its own run.
The Audit screen has a **Started by** column and a **Nobody watching** view that answers the
question directly. An unattended run is the one nobody is there to notice going
wrong, which is the reason it is worth being able to find.

The fourth of those exists so the column never overclaims. Two rows have no person behind them at
all: the boundary and isolation rows written at start-up, and the refusal written when a caller
cannot be identified at all. Those say the deployment, not a person, and they stay out of
**Nobody watching**, which asks what ran on somebody's authority rather than what the deployment did
by itself.

Nothing about existing rows changes. Every row already written, and every row a person's own click
writes from now on, reads as a person, because that is what it was.

### The live screen and live channel updates work again, and one request can no longer end the app

The app opened its two WebSockets against its own address, so they travelled through Vite's `/api`
proxy. Vite is run through bun, and under bun that proxy does not carry a WebSocket: neither the
Bot's screen nor live channel updates ever connected, and the browser retried in a loop. Worse, an
upgrade the server answered with an ordinary HTTP response — a 503 when a Bot's computer is not
running, which is exactly when somebody opens the screen — crashed the process that served the app,
taking the server and the worker with it in development. Where Vite serves the app — the dev server
and the desktop's `vite preview` — both sockets now address the server directly, so nothing upgrades
through the proxy and the proxy no longer offers to carry one. In production the server serves the
app itself and answers the upgrade on the same origin, so the sockets stay on the browser's own
host, which is what an ingress terminating TLS on 443 requires and a fixed server port would break.

## 0.0.8

### A desktop shell that installs OpenBot and then becomes it

One window, on macOS, Windows and Linux. From a machine with nothing on it, one click fetches the
deployment for this release, pins every image to the digest the release published, generates the
secrets that are OpenBot's to generate, raises the containers, applies the migrations, installs the
dependencies, starts the host processes, waits until both the API and the app answer, and then shows
OpenBot in the same window. It is not a launcher for a browser tab. Stop takes the stack down, closing
the window hides it to the tray, a second launch hands over the window that already exists, and
quitting stops what starting started. Windows is told what it needs before anything else runs: WSL,
its kernel, virtualisation and administrator rights are each named with the command that fixes them,
because none of them is something OpenBot can fix on somebody's behalf.

### A title or name that is only spaces is refused rather than stored

Sandboxed components, skills, custom servers and the component catalogue each accepted a title, slug
or id made entirely of whitespace, and stored it. What came back was a row nobody could identify and,
in the catalogue's case, entries that were empty strings. Each endpoint now refuses those the way it
refuses a missing field, and the catalogue drops empty entries instead of keeping them.

### A malformed socket message no longer takes the screen down

The live screen and the channel socket both assumed every payload they received was an object of the
shape they expected. Anything else threw inside the handler, which in a browser means the surface
stops updating with nothing on screen to say why. Both check the shape first and ignore what does not
match.

### The worker refuses a bad server URL when it starts, not when it first needs it

`SERVER_INTERNAL_URL` was read as a string and used as one. A value that was not an http or https URL
failed later, inside whichever call happened first, with an error about that call rather than about
the setting. The worker validates its environment up front now and normalises the URL, so a typo stops
it immediately and says which variable is wrong.

### A sandbox template that is not valid JSON is reported as a sandbox error

A malformed template surfaced as a raw parse error from whatever tried to read it. It is a
`SandboxError` now, which is what the caller already handles and what the surface already knows how to
show.

### A duration written in capitals is understood

`durationMs` accepted `30s` and refused `30S`. Units are read case-insensitively now.

### The supervisor refuses a `HostPort` that is not a port

The value went through a bare `parseInt`, so `80abc` became 80 and an out-of-range number was used as
given. Digits and range are checked, and anything else refuses to start rather than binding somewhere
nobody asked for.

### The audit endpoint refuses a bad date or limit instead of guessing

An unparseable `from` or `to`, or a `limit` that was not a whole number, was coerced and the query ran
against whatever came out. All three are parsed strictly now and a bad one answers 400.

### Chat content that does not parse is dropped rather than thrown

One malformed entry in a user message threw and took the whole message with it. The malformed part is
dropped and the rest is delivered.

### The example package is read by a path the host accepts

It was addressed by a URL pathname, which is not a path on Windows. It is read by a real path now.

### The app can be served from a built bundle, and listens on both loopbacks

The app's only start script was `dev`, which runs a Vite dev server. That meant `NODE_ENV=development`
on a freshly installed product: the SDK drew its developer inspector over the top, with hot reloading
and source maps behind it. There is a `serve` script now that builds once and serves the build. Both
it and `dev` hand Vite to Bun directly, because `node_modules/.bin/vite` begins `#!/usr/bin/env node`
and a machine with Bun and no Node exits 127 without saying why. Vite is also told to listen on `::`,
since Node resolves `localhost` to `::1` and Bun to `127.0.0.1`, so binding one of them left whoever
asked for the other looking at nothing.

### A person's Stop is recorded as a stop, not as a failed action

Pressing Stop mid-action aborts the request, and the gateway wrote that outcome beside the decision
row as a failure — the same `computer.action_failed` type it writes when a computer is unreachable or
times out. The row's message already said the action was stopped, but anything counting failures by
type, the natural way to watch for outages, read every Stop as one. A stop now writes its own type,
`computer.action_stopped`: the action did not happen and nothing broke. The audit page already groups
it with the other did-not-happen outcomes, and a policy dry-run skips it the way it skips a failure,
since both sit beside a decision row that is already scored.

### A malformed `DATABASE_URL` is refused without printing the password

`DATABASE_URL` is taken apart before it reaches Bun, and the string most likely to fail that parse is
one with a stray character in the password. The refusal for an unparseable value quoted the whole
string back to name the fault, which wrote the database password into the log line that reported it.
It now names the variable and the shape it expects, the way the other refusals beside it already do,
and never echoes the value.

### Wiping a computer is recorded even if clearing its stored state fails

Resetting a computer destroys the profile first and wrote the audit row last, after two Postgres
deletes. A connection reset, a failover or a statement timeout in either delete threw before the row
was written, so the most destructive button in the product could leave a wiped computer -- every
login gone, no undo -- with nothing on the trail to say who wiped it or when. The row is now written
as soon as the profile is gone, which is the point after which nothing can be put back. A failure in
either delete is still reported to the caller.

### Pressing Stop is recorded as a stop, not as a computer that is not running

The computer transport answered a Stop correctly only when it arrived before the request left. The
caller's signal is handed to `fetch` precisely so a Stop can also land mid-action, and a fetch
aborted that way rejects with an `AbortError`, which fell through to the message for a computer that
cannot be reached. The person was told their own click had failed because the assistant's computer
was not running, and the gateway wrote that sentence into the action's audit row as its failure --
so a deliberate stop read back as an outage. A genuinely unreachable computer and a timeout still
say what they said.

### A component the server refused is no longer drawn anyway

A sandboxed component asks the server at call time whether the Bot may still use it, and a refusal
is recorded so the drawing can be replaced with a card saying so. The renderer looked that refusal
up under `props.toolCall.id`, which is the shape a tool HANDLER is given; a renderer's props carry
the id flat, as `toolCallId`. The lookup key was therefore always undefined, the refusal was never
found, and the component rendered as though it had been allowed -- so revoking a component from a
Bot did not take effect on screen until the five-second grant poll caught up, and a failed decision
request showed nothing at all.

### A component whose name has a stray space is the same component

The catalogue announcement asked whether each component's `name`, `title`, `kind` and `description`
were more than whitespace, and then published the untrimmed strings. A `name` is a component's
identity -- it is what `syncCatalogue` compares against what is already published, what `decide` and
`listForAgent` look up, and what a grant names -- so a build shipping `" weatherPanel "` added a
second catalogue row beside `weatherPanel`: published, ungranted by anybody, and impossible to hold
a Bot back from under the name people use. The four fields are now stored as the strings the guard
approved.

### A password with a `%` in it says so, instead of failing as `URI error`

`DATABASE_URL` is taken apart before it reaches Bun, and each part is percent-decoded. A part
holding a `%` that starts no escape -- `postgres://openbot:100%pure@host:5432/openbot`, which a
generated password produces often enough -- is a string `new URL` accepts and `decodeURIComponent`
rejects, so the server stopped with `URIError: URI error` and named neither the variable nor the
part. It now refuses with the same kind of sentence as every other malformed address: which part is
wrong, and that a literal `%` must be written `%25`.

A correctly encoded password is unaffected.

### An empty Bot `PORT` is unset, so NaN never reaches Bun.serve

`PORT=` on `agent-bot` and `agent-langgraph` used to parse as `NaN` (`??` does not treat empty as absent) and `Bun.serve` bound an ephemeral port while compose still published 4200/4201. A prefix typo (`42o0`) started on 42. Empty now means the shipped default; anything that is not a whole port number refuses to start.

### The server connects to Postgres on Windows, and `localhost` is no longer a coin toss

Two separate faults, both of which stop a deployment reaching its own database and neither of which
says so.

The connection address went to Bun as a URL. Bun reads such a URL's path, the database name, as the
path of a unix socket, ignores the host and the port, and fails to open a socket Windows does not
have (oven-sh/bun#27713). The server could not reach Postgres there at all, while `psql` inside the
container and a plain TCP connection from the same machine both worked, which makes it look like a
network fault rather than a parsing one. The address is now passed in parts, and `DATABASE_URL` is
removed from the environment as it is read, because Bun prefers that variable to the parts it was
handed and would otherwise put the address straight back through the same parser. A URL with no host
or no database is now refused by name instead of connecting somewhere nobody chose.

Separately, Compose published its loopback ports on `127.0.0.1` only. `localhost` resolves to `::1`
and `127.0.0.1` in an order the platform decides, and a client handed `::1` first does not fall back
to the other, so the same configuration worked on one machine and failed on the next for a reason
nothing in the error mentions. Every loopback port is now published on both addresses. Both are
loopback, so nothing became reachable from another host.

### A bad `COMPUTER_MEMORY_BYTES` refuses to start the supervisor, instead of capping a computer at 512 bytes

`COMPUTER_MEMORY_BYTES=512m` used to parse as `512` via `parseInt`, which Docker accepts as a memory
cap Chromium cannot live in. Empty `COMPUTER_MEMORY_BYTES=` is still unset (no cap). A value that is
not a whole number of bytes now exits before any computer is created.

### An IPv6 address in `AGENT_ENDPOINT_ALLOWED_HOSTS` now matches however it is written

The endpoint check compares the list against the address as the URL parser spells it, compressed
and lower-case, while the list kept each IPv6 entry as the operator wrote it. `[0:0:0:0:0:0:0:1]:8443`
was therefore a line that silently never matched, the failure the list's other refusals exist to
prevent. Stripping the brackets on both sides also folded two different names into one, so naming
`[fd00::1:8443]`, an address, admitted `[fd00::1]:8443`, another address on a port, and the other way
round. Bracketed entries are now stored in the parser's spelling, with the port kept as written, and
compared with their brackets on; an entry the parser does not read as an address is refused at boot,
naming the entry, as a URL or a wildcard already was. Names and IPv4 entries are unaffected.

### A Bot's own decline is only recorded against a Bot the caller may reach

A Bot reports that it declined a request through the person's session, and the audit row says
`reportedBy: the Bot itself`. The route wrote that row for any agent id in the path, without asking
whether the caller could reach that Bot, so any signed-in person could put a decline, in any words,
against any coworker, one they cannot see included, and an administrator reading the trail would take
it for something the Bot said. The route now asks the store first, as every other route on a Bot
does, and answers not found for a Bot the caller cannot reach, writing nothing.

### The engine socket the supervisor is given can be pointed somewhere else

Compose mounted `/var/run/docker.sock` into the supervisor as a fixed path. That is correct for
Docker, and for Podman on macOS, where `podman machine` symlinks it to the rootless socket inside the
virtual machine. It is wrong for rootless Podman on Linux, where the path is either absent or, with
`podman-docker` installed, a symlink to `/run/podman/podman.sock`, the rootful socket, which is not
the one running. The supervisor held a dead socket and every attempt to give a Bot a computer failed
with a message about not reaching Docker.

The mount source is now `ENGINE_SOCKET`, defaulting to `/var/run/docker.sock`, so nothing changes
unless it is set. On rootless Podman on Linux, set it to `$XDG_RUNTIME_DIR/podman/podman.sock`.

### A Bot's computer is waited for properly on Podman, and the supervisor can reach the engine there

Two things stopped OpenBot running on Podman, which nothing had tried before.

The supervisor could not reach the engine at all: `The supervisor could not reach Docker`. The socket
is there and the mount is right, but Podman's virtual machine runs SELinux and labels the socket in a
way a container is not allowed to read. The supervisor now declares `label=disable`, which is what
that needs and which changes nothing on Docker.

Then every cold start of a computer raced the first request to it. Readiness was read off the image's
`HEALTHCHECK`, and Podman does not report one: its images are OCI-manifest, the OCI image config has
no healthcheck field, and the instruction is dropped both when Podman builds an image and when it
pulls one that has it. With no health to read, the supervisor fell back to accepting a container that
was merely running, and a running container is not a browser that is answering, so the first request
arrived at a port nothing was listening on and came back as a computer that is not running. The
supervisor now states the healthcheck when it creates a computer instead of inheriting it, so
readiness no longer depends on how the image was built. On Docker the behaviour is unchanged.

## 0.0.7

### The published service images are zstd rather than gzip

An image pull was already a compressed transfer, so this is not compression where there was none; it
is a better algorithm for the same job. `agent-computer` goes from 962 MB to 886 MB on the wire, and
zstd inflates several times faster, which on 2 GB of Chromium is worth more than the 8%. The saving
comes from recompressing the layers that arrived from somebody else's registry, where nearly all of
the bytes are, so the images no longer share layers with a gzip pull of the same base.

This applies to the five `ghcr.io/copilotkit/openbot-<service>` images and not to
`ghcr.io/copilotkit/openbot`. Reading a zstd layer needs a client that supports it, which Podman and
current containerd do; the single image is pulled by deployments running whatever they have, so it
stays gzip.

### A release publishes every service's image, not just the one

`ghcr.io/copilotkit/openbot` was the only image a release produced, so anything running the Compose
stack built `agent-computer`, the supervisor, both Bots and the migration image from source on
every machine. That needs a toolchain and it needs several minutes, most of them Chromium, and it
is the difference between a deployment and a laptop being able to start at all.

Each of those is now published beside it, at `ghcr.io/copilotkit/openbot-<service>`, carrying both
`linux/amd64` and `linux/arm64` so one reference works on a server and on an arm64 laptop. Every
image gets its own build provenance attestation, and `container-images.json` on the release pins a
digest for all of them rather than for one.

Nothing changes for a checkout: unset, `COMPUTER_IMAGE`, `SUPERVISOR_IMAGE`, `BOT_IMAGE`,
`LANGGRAPH_IMAGE` and `SERVER_IMAGE` name local tags and Compose builds them as before. Point them
at published digests and set `IMAGE_PULL_POLICY=missing` to pull instead. `docs/releasing.md` shows
reading the references out of `container-images.json`; `docs/configuration.md` lists the settings.

CI now builds those five Dockerfiles too. Nothing did before, because they are built by
`docker compose up --build`, which only the smoke journey runs and which cannot run in CI, so a
broken one surfaced during a release after the first image had already been pushed.

### A skill can be written in the conversation instead of retyped into a form

A skill is four fields and an instruction a Bot follows, and the instruction is the one that decides
whether the skill works. The only place to write it was a textarea on `/skills`, which meant having
the conversation, getting a good draft in the transcript, and then copying it out and retyping it.
Mostly nobody bothered, which is how a deployment runs for months with no skills in it.

The example package now ships a `skill-creator` skill, granted to `general-assistant`. A Bot holding
it is offered four tools for listing, reading and saving skills; every other Bot is offered none of
them. It interviews you about the skill you want, looks at what already exists before naming it,
rehearses it against one realistic request, and then saves it.

The save is a card, not something that happens quietly. It draws the command, the title, the declared
tools and the whole instruction, and writes nothing until a button is pressed. A skill appears in
everybody's `/` menu with somebody's name on it, and saving is also how an edit is spelled, so an
unattended save could replace a skill somebody is already using.

The tools run in the browser as the signed-in person, over the same `POST /api/plugins/skills` a
person uses, so who may take a slug is answered the same way and the `configuration.changed` audit
row is written the same way.

### Resetting a computer clears the activity pane

Resetting a Bot's computer deletes the browser profile it worked on, but the activity pane beside the
chat went on listing the commands and file operations that ran there. They sat alongside anything the
Bot did afterwards with nothing to tell the two apart, and only reloading the page cleared them. The
pane now forgets a Bot's history when that Bot's computer is reset. Stopping a browser is unchanged:
the profile survives a stop and is meant to resume, so what it did is still true of the machine.

### A person can set standing instructions that every coworker follows

Settings now has a box for standing instructions: one piece of text per person, saved once and
spliced into every built-in coworker's prompt, in every channel, on every run, including the runs a
routine starts overnight. It is the place for what is true of every task rather than of any one of
them, such as how somebody wants to be written to or what their company is and is not to be called.
A coworker's role still decides what it does; these decide how it does it, and the prompt says so,
so an instruction cannot quietly redefine what a coworker is for.

Instructions belong to the person who wrote them. Nobody, administrators included, can read or set
somebody else's, and they are deleted with the account. A coworker running at a remote AG-UI
endpoint is not sent them, since this deployment does not compose that prompt. Nothing is added to
any prompt until somebody writes something, so a deployment where nobody uses this behaves exactly
as before.

This adds migration `0026_user_instructions`, which creates one table.

### A coworker can be made in the conversation, and it starts able to reach nothing

A coworker without an endpoint runs on its role description, which becomes the standing instruction
handed to a model on every turn in every channel it is in. It is the hardest thing anybody is asked
to write cold, so people write a sentence, get a coworker that answers vaguely, and never go back to
the field that decided everything.

The example package now ships a `bot-creator` skill, granted to `general-assistant`, with tools for
listing, reading and saving coworkers. It asks the follow-up your last answer calls for, reads the
roster to say when something already does the job, and can be told to make one like an existing
coworker but for a different job, then go and read what that coworker actually runs on.

The card shows the name, the job, the skills and the entire role description, scrolled rather than
clamped, because that text runs on somebody's behalf. What is made is granted nothing: it can reach
no connector, no tool and no browser until somebody grants it, and a conversation with it says so.

Like the skill tools above, these run in the browser as the signed-in person over the endpoints a
person uses, so who may create a coworker is answered the same way and `bot.created` carries the
actor.

### A conversation has a name of its own

A channel's name was only the names of the Bots in it, so asking one Bot about six unrelated things
gave six rows reading the same thing, told apart by a preview of whatever was said last, which is
usually the tail of an answer and says nothing about the question. A conversation is now named from
its opening exchange, and the roster's second line holds that name instead of the preview, falling
back to the preview until a name exists. A row is never blank and never worse off than before.

Two things a deployment should know. The opening exchange, up to 600 code points, is sent to whatever
`tenantPackage.model` names, which is the same provider the Bots already use, so it is not new egress
but it is sent as housekeeping rather than because somebody asked for it. And the second line now
says what the conversation is about instead of what was last said.

It runs on the work queue rather than as a headless turn, so naming a conversation never takes the
Intelligence thread lock and cannot refuse somebody's own next message with a 409. A deployment with
no model key names nothing and carries on.

### The trail says who a coworker was opened to

Making a coworker public admits every signed-in person to it, and being admitted to a coworker is
being allowed to act as it — with the connectors, the tools and the browser it was granted. It is one
click in the coworker dialog. The `bot.created` and `bot.updated` rows recorded the name, the
endpoint and whether a key was set, and said nothing about this, so an edit that opened a coworker to
the whole deployment was byte-identical on the audit page to one that corrected its title. Both rows
now carry the visibility, on every edit rather than only the edit that moved it, so reading the trail
forward says who could reach each coworker at any point.

### Duplicating a Bot in the box keeps its instructions

A coworker that runs on this deployment's own Bot has no endpoint — it has a prompt, which is the
whole of what makes it that coworker. Duplicate rebuilt every copy from the endpoint alone, found
none, and fell back to the managed Bot with the prompt dropped, so the copy carried the name, the
title, the role and the avatar and none of the instructions. Its entire instruction became the one
sentence of role description, which is the shape behind the compliance answer this repository
already has a note about. The two coworkers the default package ships are both of this kind, and one
of them is a careful do-not-fabricate instruction. A copy now keeps the prompt and stays a Bot in the
box, which also means it can still be granted the right to hand work on — written as a hosted
coworker it could never hold that grant, however the original was set up — and copying one no longer
needs a managed Bot to fall back to.

### Hiding a coworker no longer hides the grants pointing at it

Hiding a coworker is a preference about your own roster — one row per person — and the grants saying
which Bots may hand work to it are a deployment-wide fact an administrator set. The Handoff section
joined the two, so hiding a coworker from your roster took every grant aimed at it off the screen:
the switch was gone, no note said why, and the count above the list quietly dropped by one. Those
grants were still in force, because a hop is decided by the grant and not by anybody's roster, so
the coworker went on being asked while the only screen that could stop it had stopped listing it.
A coworker you have hidden now appears in that list when a grant already points at it, marked as
hidden from your roster, so it can be switched off. One you have hidden with nothing granted to it
stays hidden.

### A tool call that failed no longer reads as one that worked

The audit page draws a row it does not recognise as `Allowed`, which is right for the many rows that
are neither a refusal nor a failure. Two rows that are failures were falling through to it: a
connector tool call this deployment permitted and the vendor did not complete, and a component's
data read that was granted and then broke. Both were drawn in the same muted colour as a call that
went through, and neither appeared under `Did not happen`, so the view an administrator opens to ask
what did not work here was short by exactly the rows they came for. A per-person connector fails on
this path every time somebody's token expires, so this was the most common failure the product has
and the one the trail was quietest about. Both now read as `Did not happen`, and both are in that
saved view. Neither is filed as a refusal: nothing was forbidden on either row.

### A blank agentId on a channel activity says which field was wrong

`POST /api/channels/:id/activity` accepted an `agentId` of only spaces, trimmed it to nothing, then
looked that up and answered `404 Agent not found`. The field was malformed rather than the agent
missing, so the answer sent whoever was integrating to look for a coworker that was never named. It
is now a `400` naming the field, which is what the same endpoint already did for malformed text.

### Audit payloads are redacted by the store as well as by its caller

Redaction of secrets out of audit payloads happened in `recordAuditEvent`, and every caller in the
tree goes through it. The store underneath it is exported, though, and its `insert` wrote whatever it
was handed, so a future direct caller would have written secrets to the audit table in cleartext.
`insert` now redacts too. Redaction is idempotent, so nothing about the existing path changes; this
is the floor under it rather than a fix to it.

### A stray space in NODE_ENV no longer lets the public example key through

A deployment that never changed `KEY_ENCRYPTION_KEY` encrypts its credential vault with the key
printed in `.env.example`, so the server refuses to start with it under `NODE_ENV=production`. That
refusal compared the variable exactly as written, while the other production refusal beside it —
private-host browsing — trimmed first. Both read the same env file, and a trailing space there is
invisible: Docker's `env_file` preserves it and so does every hosting dashboard with a text box. So
`NODE_ENV=production ` tripped one refusal, slipped past the other, and started the deployment on the
public key with only a warning at boot. Both gates now ask the same question the same way.

### A tool result from an MCP server with an empty part no longer crashes the turn

Reading a tool result cast every part to an object and asked for its type. A `null` or missing entry,
which a vendor's MCP server is free to send, threw instead, and the turn that had just called the
tool failed. Such a part is now named `[unknown]`, which is the same naming-rather-than-dropping the
surrounding code already does for parts it does not recognise, so the rest of the result still
reaches the Bot.

## 0.0.6

### Setting up needs one Intelligence credential, not two

`COPILOTKIT_LICENSE_TOKEN` is no longer required. Managed Intelligence derives entitlement from the
project key, so the second credential people were sent to fetch had stopped existing, and startup
was still refusing to boot without it. A deployment now needs `INTELLIGENCE_API_URL`,
`INTELLIGENCE_GATEWAY_WS_URL` and `INTELLIGENCE_API_KEY`. A licence token is still read and still
forwarded to the runtime when set, which is what a self-hosted Intelligence with its own licence
needs.

The Helm chart failed harder than the docs did: it *required* `secrets.licenseToken`, so a
managed-Intelligence install was refused at `helm install` rather than merely misdocumented. That
value is now optional.

### Duplicating a coworker keeps the endpoint it was copied from

Duplicate used to point every copy at this deployment's own managed Bot, whatever the coworker being
copied ran on. Duplicating one you host yourself gave back something that looked identical on every
screen, carried the same name, title and role, and answered from a different process. The copy's
connection tab then said it ran here and stopped showing an endpoint at all, so the swap was
invisible in the one place you would have checked. A copy now runs where its original ran, and the
managed Bot is used only when the coworker being copied had no endpoint of its own, which is the
same fallback that applies when you create one without an endpoint. It does not inherit the
original's key: that is a reference into the vault, and two coworkers sharing one credential would
mean rotating either one's key silently changed the other's, so a copy starts without one. On a
deployment with no managed Bot configured, duplicating a coworker that brought its own endpoint now
works instead of being refused with advice to give it an endpoint it already had.

### Connecting an account survives a vendor that is down

Finishing a connection used to end on a blank server error if the vendor could not be reached at the
moment you were sent back, whether that was a refused connection, a name that would not resolve, or
fifteen seconds of silence. It now ends where every other failed connect already ended: back on
Connected accounts with a note, and nothing stored. Pressing Connect for a vendor this deployment
has not introduced itself to yet behaves the same way, answering 502 rather than a server error, and
that message now covers a vendor that could not be reached as well as one that turned the
registration down.

A connection whose grant cannot be written to the vault ends the same way, rather than on the blank
error it used to give somebody who had just finished consenting.

Because the person is told the same thing whatever went wrong, the server log is now where the
difference lives. Three lines to look for: `oauth-token-endpoint-unreachable` and
`oauth-registration-endpoint-unreachable` name the vendor and the cause, and
`oauth-connection-not-recorded` says a consent completed and could not be kept. A fourth,
`oauth-token-endpoint-unusable`, means the fault is this deployment's catalogue rather than the
vendor.

### A custom MCP server token is sent with the scheme it names

Every token stored against a custom MCP server went out as `Bearer`, whatever the vendor asked for.
A server that forwards the header to an API speaking Basic auth still answers the handshake and the
tool listing, so the Plugins page showed the connector connected and its tools offered, and every
real call came back 401. DataForSEO's hosted server behaves exactly this way.

A token that begins with `Basic ` or `Bearer ` is now sent as written, so paste the credential the
vendor gives you, scheme and all. A bare token is still sent as `Bearer`, so nothing already
working needs to change.

### A conversation is no longer stuck after a tool call went unanswered

A tool that runs in the browser can be torn down while its call is still open, most often because
the tab was closed or reloaded mid-run. The call stayed in the thread with no result, every retry
sent it back up, and the model API refused the whole conversation with `Tool result is missing for
tool call ...`. The next three things the person typed failed identically, and the only way out was
to notice that and start another channel.

A chat turn now drops a tool call nothing is going to answer before the conversation reaches the
model, on a built-in Bot and on a remote one alike. Routines already did this for the history they
seed, and now share the one filter, with a stricter rule than theirs was: a result counts as an
answer only if it arrives before the next thing the person said, matching what the model API
enforces, so a handler that resolves after the person has typed again no longer looks like an
answer. A routine's seeded history that held such a late result used to keep both halves and fail
at the model; it now drops both and runs. A result that sits ahead of its own call, or a second
answer to a call already answered, is dropped as well rather than sent where no provider accepts
it. Ids are never rewritten and the stored thread is untouched, so the transcript still shows what
happened and a call waiting on a resume still gets its result. The same filter also covers a Bot
answering a relayed question, whose seeded conversation kept every tool call and no tool result.

### Reopening a channel no longer hides the end of the last conversation

Opening a channel joins the realtime gateway, and the snapshot the join returns can lag the durable
store. When it did, the last exchange of a finished turn was missing from the transcript on every
reload, with no unread marker or anything else to explain the gap, and the stored copy never got a
chance to replace it because history was only restored into an empty channel.

The stored thread now wins whenever it holds more than the channel does and holds everything the
channel already shows. A message typed while history is still loading is not in the store yet, and
a run still streaming has messages the store has not seen, so neither is rolled back.

### The transcript stays with the question when an answer starts arriving

Sending a message carried it up to the top of the view, correctly, and then the Bot's first token
threw the conversation back to its very first message, with the answer being written several
screens below the fold. It happened on every turn, from wherever the reader happened to be
scrolled, so every answer began with a scroll back down to find it. The transcript now holds the
question in place for the whole turn, and the scroll that puts it there is animated rather than a
jump — unless the reader has asked their system for reduced motion.

### A conversation started from the sidebar is recorded like one started from the home screen

The trail had a `channel.routed` row for every conversation begun in the home composer — the
coworker it went to and why, whether inferred or named with `@` — and nothing at all for one begun
from the sidebar's +, a coworker's card or its profile, which read exactly like a row that failed
to write. Picking a coworker in that To: field is now recorded the same way an `@` is.

### A browser clock that runs ahead no longer hides what a routine said

The roster line and unread dot for a channel are moved by the last report that arrived, and only
ever forwards. A browser whose clock was ahead stamped its report into the future, and then every
report from a correct clock — a routine's reply, a relayed handoff answer, another member's browser
— was dropped without a word until the real time caught up: the reply was in the thread, and the
roster never said so. A reported time is now capped at the server's own clock.

### An empty supervisor PORT is unset, not an ephemeral bind

`PORT=` left blank in compose or a `.env` used to reach `Bun.serve` as `NaN`, so the supervisor
bound a random port while the published mapping still pointed at 4300. Empty now means the default
4300; a non-numeric or out-of-range value refuses to start instead of binding port 30 from a typo
like `30o0`.

### Tool arguments and results are redacted in the audit trail whatever their spelling

The sensitive-key list redacted `tool_result` and `tool_arguments` but not `toolResult` and
`toolArguments`, which is the spelling MCP and computer tool calls use. Those payloads were stored
verbatim in `audit_events.payload`, nested ones included, while every other sensitive key already
carried both spellings. New rows are redacted; rows already written are not rewritten, so a
deployment that has been running MCP or computer tools still holds unredacted arguments and results
in its existing trail.

### An IPv6 address listed in `AGENT_ENDPOINT_ALLOWED_HOSTS` is now actually allowed

A bracketed IPv6 host was normalised one way when the list was read and another way when an endpoint
was checked, so the two could never match: `[::1]:8080` became `::1]:8080` on one side and
`::1:8080` on the other. Registering a Bot at a listed IPv6 address was refused as a private
address anyway. IPv4 was unaffected.

### An empty `PORT` no longer starts the server on a port nobody asked for

`PORT` and `SERVER_PORT` name one number, and either is meant to move the server. A `PORT` that was
declared but empty — a compose file passing a variable the host never set, or `PORT=` left in a
`.env` next to a `SERVER_PORT` that was set — was read as "set to nothing": `SERVER_PORT` was
ignored, the number parsed to `NaN`, and the server came up on an ephemeral port while everything
that polls `SERVER_PORT` reported it had never started. An empty value now counts as unset, the way
every other setting already treats it, and a value that is not a whole port number (`30o1` used to
start the server on port 30) refuses to start instead.

### `TRUSTED_ORIGINS` falls back to the port the app is actually served on

Unset, it fell back to `http://localhost:3000`, while the app is served on 3010 everywhere else in
this repository. `appUrl` reads the first trusted origin, so a deployment that left the variable
blank built OAuth redirects against a port nothing was listening on.

### Coworkers are made in a wizard and managed in a dialog

Creating a coworker is now a three-step wizard — who it is, who may see it, then where it runs,
with **Built in** offered only when the deployment actually has a managed Bot to run it on.
Managing one is a dialog opened from wherever the coworker appears, with sections for its profile
(each field edited in place), what it may reach, its connection, handoff grants, routines, and the
hide/duplicate/delete verbs — usable on a phone, where the old side panel hid most of this. The
panel beside a conversation slims down to who-you-are-talking-to plus two buttons: start a new
channel, or open that dialog.

### Routines live on each coworker

The sidebar's global Routines entry is gone; a coworker's routines are a section of its own dialog,
since a routine is something *it* carries out. The `/routines` page still answers direct links.
Each routine row now wears its state as chips — the channel it posts to, how the last run went, and
either the next run, **Paused**, or **Due** when a firing is waiting on the sweep (which used to
render as "Next 5 hours ago").

### A built-in coworker is no longer asked for credentials it will never need

A coworker running on the deployment's own Bot was nagged for a callback token and shown an
endpoint form. Its connection tab now says what is true — it runs here, nothing to connect, nothing
to authenticate. In the same spirit, the handoff panel explains once when a coworker cannot hand
work on (it runs as its own agent, outside this deployment's loop) instead of offering switches the
server can only refuse; its existing grants stay visible so they can still be revoked.

### A conversation is given a name of its own

A channel was labelled with the names of the Bots in it, so every conversation with the same
coworker read the same on the roster, and the only thing telling two of them apart was a preview of
whatever was said last. That preview is usually the tail of an answer, which says nothing about the
question that prompted it. Once a conversation has an opening exchange, the deployment's own model
is asked for a few words naming what it is about, and the roster draws those words in place of the
preview. A deployment with no model key configured names nothing and looks exactly as it did before.

### A channel stops showing a working indicator once its turn has ended

Sending a message and then opening another channel before the reply arrived left the first channel
showing three bouncing dots on the roster, and they stayed there after the answer had landed and
been drawn into its preview, until the roster was refetched for some unrelated reason. A person's
own turn is reported by the browser, because the server is not told when one begins, and that
reporting was keyed on state belonging to the channel screen: opening another channel replaced the
screen, and the replacement reported the channel it had just opened rather than the one still
working. The report now belongs to the turn instead of to the screen, so the channel that was
running is the channel told when it stops. Opening a channel also no longer announces that it is
idle twice before anything has run in it.

### A hop the boundary refused now names the Bot that was refused

The audit page renders its Bot column from `payload.bot` and nothing else. `agent.handoff_offered`
and `agent.handoff_delivered` were given that key; the four rows either side of them — a hop
refused, a hop retried, and a hop that failed for good — were not, so they showed a dash where the
Bot belongs. Those are the rows somebody actually opens the trail for: a hop that happened is visible
in the transcript anyway, and a refused or lost one is visible nowhere else. All four now name the
asking Bot, exactly as the accepted pair and `agent.escalated` already did.

### A failed tool refresh no longer leaves a connector offering nothing

Refreshing a connector's tools replaced the list with a delete and then an insert, as two separate
statements. Whenever the second did not land — a pod killed mid-refresh, a dropped connection, or a
server answering `tools/list` with the same tool name twice, which the table refuses — the delete had
already committed on its own. The table is shared, so every replica lost that connector's tools at
once, every grant an administrator had made was silently un-offered, and the Bot was told it holds
none of that vendor's tools. Nothing brought them back until somebody read the error on the Plugins
page and pressed Refresh. The two statements are now one, so a bad refresh is recorded and the tools
already held are left alone, which is what the code always claimed to do.

### A rule tried in dry-run now says what it would have refused a Bot's tools

`dry-run` exists so a boundary can be measured against live traffic before it starts refusing
anybody. It worked that way for the browser, and not for connectors: a tool call the rule matched was
recorded only as the call that then went out, so `Blocked` on the audit page — and any query behind
it — answered "this rule would have refused none of them" about calls it would have refused. A rule
about `mcp.server`, `mcp.tool` or `mcp.effect` therefore looked inert, and enforcing it started
refusing Bots with nothing in the trail to have warned anybody. A refused tool call is now recorded
whatever the mode does with it, carrying `carriedOut` so a reader can tell a call this deployment
stopped from one dry-run recorded and let past. Enforcing deployments behave exactly as before.

### A policy dry-run no longer counts a failed action twice, or invents a change it did not make

Testing a boundary against recent history replayed three kinds of audit row, and one of them is a
duplicate: a permitted action that fails is recorded both as the decision that allowed it and as a
separate failure row, so every failed action was scanned and scored twice. Worse, a dry-run policy
carries a refused action out, so a refused action can fail too — and its two rows disagree, the
decision row saying "refused" and the failure row reading as "allowed", so a candidate policy that
refused it identically was reported as a new refusal it never introduced. The replay now scores each
action once, from the row that recorded its decision.

### A message no longer routes to a specialist because a longer word contained a connector's name

When the intent router falls back — it is unreachable, or it declines — and exactly one coworker can
reach a system the message names, the message goes to that coworker. The name was matched as a bare
substring, so "how do I deal with a slacker" matched the **slack** connector and "una jirafa" (a
giraffe) matched **jira**: a message naming neither system was pinned, for the life of the thread,
to a specialist that could not answer it. A connector's name now has to appear on a word boundary,
so a system named on its own still routes and one buried inside another word does not.

### The audit page no longer says "Allowed" about six kinds of refusal

A hop one Bot was not allowed to make, an endpoint this deployment would not dial, a rotation the
vault refused and a sign-in it turned away were all drawn as **Allowed**, in the muted colour every
ordinary row uses, and none of them appeared under **Blocked**. The same for a hop that ran out of
attempts and a question that reached nobody, which are "Did not happen" rather than allowed. The
page recognised six refusal types and the six added since were never added to it. Refusals now read
as refusals, the two saved views are built from the same lists the rows are labelled from, and a
refusal added later is added in one place or in none.

### A conversation deleted while a server was reconnecting no longer lingers on the screen

Announcements between servers travel as Postgres notifications, which reach whoever is subscribed at
the moment they are sent and are never replayed. While a server's subscription was down — a database
restart, a failover, a rolling upgrade — every channel deletion, pin and message announced in that
window was lost, and nothing afterwards asked for it again.

The browser could not notice. Its own connection to the server stayed open throughout, so the
refetch it already does when that connection comes back was never triggered, and the roster went on
showing a conversation that had been deleted until the page was reloaded.

A server now tells the browsers it is holding to refetch when its subscription is re-established.
Nothing to configure, and no change for a deployment whose database connection never drops.

### A Bot can answer with a picture instead of describing one

Ask for a chart and a Bot replied in prose, or handed back a fenced block of HTML for somebody to
read instead of look at. Set `OPENBOT_GENERATIVE_UI=true` and it may answer with an interface it
writes itself, drawn in the transcript. Off unless asked for, and deliberately so: it runs code a
model wrote, so a deployment acquires the capability by choosing it rather than by upgrading.

### The sidebar collapses, and the roster is reachable on a phone

The sidebar could always collapse, but nothing in the app ever drew the trigger. The only
affordance was a 16px transparent rail carrying `tabIndex={-1}`, which the eye could not find and
the keyboard could not reach. Below 768px that same sidebar becomes a sheet whose open state starts
false, so with no trigger the roster was unreachable on a phone, and the roster is how you reach a
channel, Skills, Agents and your own account. There is now a toggle in the header each screen
already draws, with Cmd/Ctrl+B on it, and the collapsed choice survives a reload: the state was
written to a cookie that nothing ever read back. Fifteen screens that previously drew no header bar
gain 40px above their heading, because the toggle has to sit at the pane's edge.

### A button drawn as a link answers the keyboard and announces itself

Six controls navigate rather than submit, so they render a router link through the shared button:
New skill, New agent, the sidebar's new-channel control, two empty-state returns, and the back
button that draws on five routes. Base UI was told each was a native `<button>`, so it wrote
`type="button"` onto an anchor, where it means nothing, and skipped the two things a non-button
needs: the `role="button"` that tells a screen reader what the control is, and Space-key
activation, which a `<button>` gets from the browser and an anchor does not.

### A Bot's answer comes back to the conversation that asked

**This reverses what 0.0.5 shipped.** The 0.0.5 notes below say the asking Bot does not relay text
on the addressed Bot's behalf, and the answer lands in that Bot's own conversation. In practice
that meant reading the answer somewhere you never asked anything, so it is now the other way
around: the addressed Bot works in a scratch conversation nobody is shown, and the asking Bot
relays what came back — attributed by name — into the conversation you are watching. What you read
is the asking Bot's account of the answer rather than the answer verbatim; very long answers are
clipped to keep the relay itself from failing.

### Channels say when a Bot is working in them

A channel whose Bot is mid-turn shows a working indicator on its roster avatar — including turns no
browser started, such as a handoff running on the server or a routine. An open conversation also
picks up turns that arrived while nobody here streamed them, so a relayed answer appears without
leaving and coming back.

### First sign-in gets an onboarding wizard

A new person lands in a short welcome wizard before the app; everyone who signed in before this
upgrade is stamped as already onboarded by the migration and sees nothing.

### Shift+N starts a new chat from anywhere

Bound across the signed-in app, shown under **Settings → Keyboard shortcuts**, and inert while you
are typing in a field. Handoff work is also picked up the moment it is queued rather than at the
next poll, so an answer's round trip no longer pays up to two seconds per leg.

### A Bot's shell can no longer reach the embedded database without a password

In the all-in-one image the cluster was `trust`-auth on loopback, and the Bot's shell runs in the
same container: it could `psql -h 127.0.0.1 -U openbot` with no password and read the audit trail,
the policy store, and the credential vault as the instance owner. The cluster now uses
`scram-sha-256` with a password generated on first init and kept beside the data, handed to the API
over the container environment. The shell has no way to learn it, so the connection is refused. An
external `DATABASE_URL` deployment is unaffected.

### A live screen that ends says so, instead of freezing the last frame

When a Bot's live screen ended — the computer stopped, or the socket failed — the message explaining
why was drawn only by a component the take-the-wheel view does not mount, so the screen sat frozen on
its last frame with nothing said. The reason is now shown where the live screen is.

### A Bot's browser drops the automation flags a person needs gone to sign in

The browser announced itself as automated (`navigator.webdriver`, the enable-automation switch),
which sites like Google refuse even when a real person has taken the wheel. Those flags are now off
at the source — the browser flag, not a script that patches `navigator.webdriver` and leaves the
other tells. A headless build still reports `HeadlessChrome` in its user agent, which only running
headed under a virtual display removes; that heavier change is tracked separately.

### An empty model reply, or a run with no question, no longer ends in silence

Two failures on strict OpenAI-compatible providers (z.ai GLM, Anthropic): a follow-up run that
carried only tool deltas and no human turn was refused outright, and a reply with no text and no tool
call ended the run with nothing on screen. A run with no human turn now carries a neutral
continuation, and an empty reply ends on a visible line rather than in silence. OpenAI, which
tolerated both, is unchanged.

### Embedded PostgreSQL initialises on a platform volume, and says so when it cannot

`EMBEDDED_POSTGRES=on` could not create its cluster on a platform whose persistent volume is an ext4
mount — Railway, and by the same mechanism most others — and it failed differently depending on where
the volume was mounted. Neither of the two paths this repo suggested worked, and the two suggestions
disagreed with each other: `docs/deployment.md` said `/var/lib/postgresql/data`, the `Dockerfile`
comment said `/var/lib/postgresql`.

Mounted at the parent, the mount arrives owned by root, `data` is not in it, and the image's
build-time `chown` is hidden underneath — so `initdb`, which has already dropped to the `postgres`
user, cannot create the directory. `postgres-init` now creates and chowns it first, as root, which is
the only step in a position to. This also fixes the plain
`docker run -v openbot-data:/var/lib/postgresql` case, which relied entirely on that hidden chown.

Mounted directly on the data directory, the mount arrives holding a `lost+found`, and `initdb` will
not initialise into a directory with anything in it. **The documented mount is now the parent,
`/var/lib/postgresql`**, which leaves `data` an ordinary subdirectory — what PostgreSQL's own hint
asks for, and what the `Dockerfile` already said. A volume already mounted at
`/var/lib/postgresql/data` and working — a Docker named volume, which arrives empty rather than with a
`lost+found` — keeps working and needs no change.

**The failure said nothing useful.** `api` waits on `postgres` and `migrate`, so neither started, the
container came up anyway, the platform reported the deploy a success, and the public URL served a
persistent 502 with the real reason visible only in the container log. A data directory that holds no
cluster and is not empty is now refused with a sentence naming the mount to use instead.

Reported by [@jerelvelarde](https://github.com/CopilotKit/OpenBot/issues/269) with the container logs
for both mount paths, which is what made the two failure modes separable.

### Turning on network policies no longer leaves the culler pod open

`networkPolicy.enabled` rendered policies selecting the server and the computers. The culler
CronJob's pod carries `component: culler` and was selected by neither, and a pod no policy selects
keeps the cluster default rather than being denied. So the switch fenced the API and the computers
and left open the one pod that wakes every five minutes carrying the API's whole environment,
`KEY_ENCRYPTION_KEY` and `BETTER_AUTH_SECRET` included, with a token allowed to create, patch and
delete Sandboxes. It has a third policy now, narrower than the other two, and
`networkPolicy.cullerExtraEgress` narrows its database egress separately from `extraEgress`. A
render that leaves any pod unfenced is refused by the chart checks.

### A sign-in a site opens in a new window is shown, and can be clicked

A Bot's browser was bound to the page it launched with, and to nothing the site opened afterwards.
Anything arriving in a new window or tab was invisible on the live screen and unreachable by input,
so the popup sign-ins that a person takes the wheel to complete were exactly the ones they could not
complete. Worse than invisible: a click at the place the popup's button was drawn went to the page
underneath it, so a person trying to finish a sign-in could navigate the page the Bot was working on
without seeing either result.

The browser now follows the window the site opens, and returns to the opener when it closes, which is
what a sign-in popup does when it succeeds. A snapshot taken before the change of page is refused
afterwards with the same "take a new snapshot" it already gives after a navigation, so a stale ref
cannot act on the wrong document.

Nothing to configure.

### Stopping a Bot's computer stops it, and the person watching is told

A computer somebody stopped came back up on its own about a second later, and reset did the same. The
live screen kept a loop asking for the Bot's current page once a second, asking for a page is what
starts a browser, and nothing tore that loop down when the browser it was showing went away. The same
loop kept the browser marked recently used, so a Bot with somebody watching was also immune to the
idle timeout and came straight back after being closed to stay under the cap on running browsers.
Those last two never involved a request at all, so nothing on the stop path could have covered them.

Two smaller failures went with it. A person who reconnected, leaving their old window open, could
have that old window's typing land in the page the new one was watching, with nothing said to either.
And a window closed while the browser was still starting left a screencast and its loop behind for a
connection that had already gone.

The screen is now held per connection rather than per Bot, so closing one only ever ends its own, and
teardown hangs off the browser closing rather than off the two requests that ask for it. A viewer
whose screen ends is sent a message saying why, whether the computer stopped, was reset, or the
screen was taken over by another window.

Nothing to configure, and no change for a deployment where nobody watches a Bot work. **The app does
not yet show that message**: it arrives at the browser and is held in state the live screen does not
read, so a person still sees the last frame until they reopen the screen. That half is tracked
separately in #287.

## 0.0.5

### One Bot can hand work to another, and reach a person when no Bot will do

A Bot asked something it is not the right Bot for can now put the question to one that is. The
addressed Bot answers **as itself, in its own conversation**, with its own tools and its own
knowledge. The asking Bot does not relay text on its behalf, so what you read is the answer that
Bot actually gave rather than another Bot's summary of it. *(Reversed since: see Unreleased — the
answer is now relayed back into the conversation that asked.)* The asking conversation records
that the question was put and to whom. A Bot that judges no other Bot will do can instead reach
the person who asked it.

**No Bot may address any other until an administrator says so.** Which Bot may reach which is an
ordinary grant, made per Bot on that Bot's own screen under **Bots it may ask**, and a Bot with no
grant is told it cannot rather than quietly trying. The pair is directional: that list is who this
Bot may ask, not who may ask it, so letting two Bots ask each other is two switches. A Bot addressed
by a name two Bots answer to is refused and both are named, because picking one would be a guess
about which colleague a person meant.

Two ceilings, because a Bot deciding to ask another Bot is a Bot deciding to spend a run:
`BOT_HANDOFF_MAX_DEPTH` is how many Bots deep a chain may go and defaults to `1`, and **`0` switches
the capability off entirely**: the tool is not offered rather than offered and refused.
`BOT_HANDOFF_MAX_PER_RUN` is how many Bots one run may address and defaults to `3`. The Helm chart
takes the same two as `config.handoff.maxDepth` and `config.handoff.maxPerRun`.

A hop that fails is reported back by the Bot that asked, after its attempts are spent, rather than
leaving the person watching a conversation that never finishes. One rough edge to know about: a hop
that is retried leaves one "asked" line per attempt in the addressed Bot's own transcript, so a hop
that took three attempts reads there as having been asked three times.

No new tables: this uses the work queue that already fires the culler.

### A conversation that used a tool no longer stops answering for good

A channel could reach a state where every turn in it failed and the only thing it said was
`Tool result is missing for tool call call_…`. Not the turn: the conversation. Everything sent
afterwards failed the same way, including a question as ordinary as what two plus two is, and there
was nothing a person could do to it from the screen.

A tool result is matched to the call above it, and a thread read back from the platform does not
always carry the two in that order. Where the result was stored ahead of its own call, this
deployment counted the call answered, sent the history on unchanged, and the model provider rejected
the whole conversation while assembling it. Handing work to another Bot, asking a person, and
calling a connector's tool could each leave a thread in that shape.

A result now only answers a call it follows. One that arrives early is moved to sit after its call,
keeping what it actually said, and a result whose call is nowhere in the thread is dropped. Affected
conversations start answering again on their own; there is nothing to run and nothing to reset.

### The framework Bot answers on 5.6-tier models, and can be told how hard to think

Pointing `BOT_MODEL` at a `gpt-5.6-*` model gave a Bot that started, reported healthy, and then said
nothing: every run was a RUN_STARTED and a RUN_FINISHED with no text between them. Those models are
run on the Responses API, which streams content blocks where chat completions streams a string, and
the run read only the string — so every delta was dropped on the floor. Both shapes are read now.
Nothing changes for a deployment on 5.5 or on Anthropic or Google.

`BOT_REASONING_EFFORT` sets how hard a reasoning model thinks: `none`, `minimal`, `low`, `medium`,
`high`, `xhigh` or `max`. Unset, the model keeps its provider's default. A value the API does not
have, or one set where it cannot be sent — a provider that is not OpenAI, or a model not on the
Responses API — stops the Bot at startup with a message naming what to change, rather than starting
with a setting that goes nowhere.

### A Bot can be asked to do something on a schedule

"Every weekday at nine, post the standup notes here" is now something a Bot can be asked rather than
something somebody has to remember. A routine created this way runs under its own creator's grants —
it can do exactly what they could do in chat, and nothing more — and its reply lands in the channel as
an ordinary Bot message: it lights the unread dot the same way any other message does, and it appears
in the transcript rather than anywhere separate. A routine that fails posts one message about its
first failure and, after ten in a row, switches itself off with a final one rather than failing
forever unnoticed.

The deployment gains two tables, via migration `0021`.

**This needs a new process.** A worker fires due routines by calling this deployment's own API server,
and a deployment that never starts one schedules nothing — the routine sits on the Routines page with
a next run time like any other, and nothing on the screen says a worker is missing. `WORKER_SHARED_SECRET`
is the credential the worker presents; a deployment without it configured refuses every handoff rather
than accepting one it cannot attribute. `scripts/start.sh` runs the worker locally; the Helm chart
turns it on with `routines.enabled` and takes the secret as `secrets.workerSharedSecret`. No new port
is opened for any of this — the worker only ever calls out to the server it already trusts.

### Turn screenshots are swept in every deployment, not one

A page a Bot opens is photographed and kept in `computer_page_frame`, so a conversation read back
later shows what it was looking at. The reaper for those rows had one caller: the idle-computer
culler, which refuses to run unless each Bot has its own computer and is scheduled only by the Helm
chart's CronJob, which exists only when `computers.mode` is `sandbox`. On Compose, on the all-in-one
image, and on the chart's own default of `shared`, nothing ever called it. One browsing Bot over
ninety days is several hundred megabytes of rows that nothing was ever going to remove.

The sweep now runs on the server, on the same hourly timer that removes old audit rows, and does not
wait for a retention policy to be configured: a month of screenshots is what the store already meant
to keep. It also removes them in batches, because one statement over that much data held its locks
for seventeen seconds.

Deployments using `computers.mode: sandbox` are unaffected in what they keep. The culler no longer
purges frames, because the server does it there too and one owner is better than two.

**On upgrade, the first sweep removes the backlog.** A deployment that has been keeping every
screenshot since it was installed will lose the ones older than a month, about a minute after the
server starts. That is the window the store has always documented and the one sandbox deployments
have been enforcing, but it has never been applied anywhere else, so it is worth knowing before the
upgrade rather than after. It is drained in batches, forty thousand rows an hour, rather than in one
statement.

### A channel a Bot has spoken in unseen shows a dot

The sidebar marks a channel when a Bot has said something since you last had it open: a dot beside
the preview, the name a touch heavier. Opening the channel clears it, your own messages never set
it, and the channel you are looking at never shows it. The marker is yours alone — per member, on
the membership row like the pin — so one person reading does not clear anybody else's dot.

The deployment gains one nullable column, via migration `0019`.

### The API can reach Intelligence and sign-in when a NetworkPolicy is on

`networkPolicy.enabled` wrote a rule for the API server that named DNS, the database and the Bots'
computers, and nothing on 443. On a cluster that enforces policy the server could therefore reach
neither CopilotKit Intelligence, nor an identity provider, nor a Bot: nobody could sign in and no
conversation ran. Two of the five shipped `ci/` targets turn the policy on, and on GKE enforcement is
the default and cannot be switched off.

Nothing said so. The pod passed every probe and stayed Ready, because `/health` answers from a
literal, so the first evidence was a timeout to a hostname that read as the internet being down.

The API now reaches HTTP and HTTPS everywhere outside the cluster's private ranges, in every
`computers.mode` rather than only `sandbox`, cut by the same exception list the computers' own policy
uses. It still cannot address another pod, a node, or a cloud metadata endpoint.

`mode: sandbox` had been working only because a rule meant for the Kubernetes API server carried no
destination and so permitted everything. That rule now covers the API server alone, and
`networkPolicy.kubernetesApiCidr` narrows it to your cluster's service range; left empty it stays as
it was, because a chart cannot know that range.

### Taking the wheel stops the Bot's shell, not just its clicks

While a person held the wheel the Bot was refused on the page, and not in the shell. `/exec` and a
workspace write went through, so a Bot could keep running commands and rewriting its `/workspace`
underneath somebody who had taken the browser at a login wall. The guard existed and covered
navigation and the four page actions; the shell arrived later and was never wired to it.

Every acting path now asks the same question in one place, so the property the documentation states
is the property the computer has. Reading is deliberately not acting: `/files/read` and
`/files/list` still answer while a person drives, because a Bot that has just been stopped still has
to be able to say what it was doing.

Nothing to configure. A Bot that acts during a takeover gets the refusal it already got for a click,
and the trail records the attempt and the failure the same way.

### A computer that was suspended once suspends again

Scale-to-zero worked once per Bot. A computer suspended, resumed, used and then left alone again was
offered for suspension on every sweep after that and never suspended, and stayed awake until the next
day. Nothing reported it, because a sweep that offers work and suspends nothing looks exactly like a
fleet that is busy.

The queue keys a suspension on the Bot id and keeps the finished row so that a late offer of the same
key collides with it rather than running the work twice. Both are right. What was wrong is that the
finished row was kept for a day, which is the window the other half of the sweep needs: a suspension
that keeps failing is held back that long before anything tries it again. One number could not be
both, so there are now two, and a finished suspension is kept for the idle window instead. That is
the same clock the offer runs on, so a Bot cannot come back round as idle until its row has gone.

Nothing to configure, and the sweep already runs on a schedule. A deployment where each Bot has its
own computer stops paying for browsers that were used once.

### A Bot's egress proxy is reachable on Kubernetes, or the install is refused

The chart named no egress variable anywhere, so a Helm deployment read the per-Bot proxy settings
nowhere and every Bot went out directly. They were always settable through `computers.extraEnv`,
which reaches the computer in both the shared and the sandbox arrangement, but nothing in the chart
or its README said so, and a setting whose whole purpose is to give a security team a per-Bot
address is not one to leave undocumented.

The other half is that setting it was not enough. A computer is allowed 80 and 443 to public
addresses and nothing else, which is almost no proxies: they sit on a private address, or on 3128 or
8080. So a proxy the network policy provably blocks is now refused at `helm install`, naming
`networkPolicy.computerExtraEgress`, rather than found later as a Bot that fails on every page.
Nothing changes for a deployment that sets no proxy, or one that already opened a path to it.

### A finished turn shows the page it opened, not the one open now

Reopening a conversation made every past turn fetch the screen as it is now, so an answer about
Hacker News from an hour ago sat under a picture of whatever the Bot had open since.

A page is now photographed where it is opened. The server takes the frame the moment a navigation
succeeds and keeps it in `computer_page_frame` under the computer and the address, which is the one
moment the screen is certainly showing the page that was asked for. Reopening the conversation shows
that frame rather than the live screen, and a turn with nothing kept names the page instead of
drawing the wrong one.

The surface used to capture it itself once the turn went quiet, and that is a race it cannot win: a
reopened turn and one that has just finished are indistinguishable from inside the component, the
same computer is driven by other conversations in between, and a resumed computer starts blank. It
filed pictures of pages the turn never opened, or none at all. It only reads now.

**Redeploy the computers with the server.** A screenshot only says which page it is of on an
`agent-computer` built after that field was added, and this is what decides whether a frame is kept.
Where each Bot has a computer of its own there is nobody to race with, so an old computer's picture is
accepted and the feature works through a rollout. On ONE SHARED COMPUTER it cannot be: another Bot's
navigation lands between the navigation and the picture, and a frame that cannot be told apart from
theirs is refused. So a shared-computer deployment that updates the server and not the computer keeps
no frames until it does, and says so in the server log each time rather than leaving somebody to
wonder.

Two things followed from making a past turn a record. Its placeholder is decided by the turn being
over rather than by whether a live frame happens to be in hand, because a tile that was live a moment
ago keeps its last screenshot and used to fall through to "Waiting for the assistant's screen…" and
wait there for ever. And opening one full size shows that same kept frame, with no live stream and no
wheel: zooming a past turn used to mount the socket and offer Take control, so the one gesture for
looking closer at what a turn did replaced it with whatever the Bot has open now.

### A conversation keeps the browsing that produced its answers

Every turn in which a Bot used a tool was disappearing from the transcript on reload. The sentence
the Bot wrote stayed; the browsing that produced it did not, the inline screen went with it, and the
footer said some messages could not be read.

The history store writes a tool call as `{id, name, args}`. AG-UI describes
`{id, type: "function", function: {name, arguments}}`. The reader validated against the second,
treated the first as damage from an interrupted run, and dropped it. It is not damage: it is how
every tool call is stored, so what looked like a guard against one bad turn was deleting all of the
real ones. Observed on a live thread where every browsing turn was counted unreadable and every one
of them was well formed in the store's own dialect.

The two spellings are now read as the same thing. The check stays for turns that really are
malformed, and a mixed or unrecognised array is still refused rather than half-translated, because a
reader that rewrites what it does not recognise is worse than one that refuses it.

### Run this on Kubernetes

A Helm chart under `charts/openbot`, Bots and all, and the fixes that installing it for real turned
up. Proven on a real EKS cluster: five workloads, replicas across two nodes, EBS volumes bound, and a
Bot opening a real page from inside AWS with the decision in the audit trail.

One chart, five targets: EKS with a shared browser, EKS with a computer for each Bot, GKE, AKS and
somebody's own cluster, with nothing but values between them. There is no cloud branching in any template. Every place the clouds genuinely differ is a
value whose default is what a plain self-hosted cluster does: the cluster's own default StorageClass,
no RuntimeClass, a plain Kubernetes Secret, an Ingress. Identity is one `serviceAccount.annotations`
map, which is all IRSA, Workload Identity and AKS workload identity are. Secrets are a plain Secret
by default and an ExternalSecret against any backend when asked, so Secrets Manager, Secret Manager
and Key Vault are a values block rather than three code paths. Gateway API is supported beside
Ingress rather than instead of it. `charts/openbot/ci` holds a values file per target.

Two replicas by default, because horizontal is the point and one replica hides every bug that is
not. A bad install is refused at `helm install`, naming the value to change, rather than discovered
in a crash loop: no database or two of them, nobody who could sign in, nobody who would be an
administrator, a key of the wrong shape, both routers enabled, or a browser asked for inside more
than one replica.

**A Bot's computer is not in an API pod.** The image runs one beside the API so that a single
container works on its own, and `EMBEDDED_COMPUTER=off` turns it off. A replica must not carry a
browser: it is a few hundred megabytes holding one Bot's logins, so scaling the API would scale
those with it.

**Migrations no longer need a development tool.** `bun x drizzle-kit migrate` cannot run in the
shipped image at all. The CLI reads a TypeScript config, which needs the esbuild that
`bun install --production` correctly leaves out, so it printed "Reading config file", exited 1 and
said nothing else. `EMBEDDED_POSTGRES=on` was therefore starting a container whose database was
never migrated, and the first symptom was the API reporting that `users` does not exist.
`server/scripts/migrate.ts` uses the migrator inside `drizzle-orm`, which is a runtime dependency
already, and keeps the same journal, so a database migrated by either tool is migrated.

**A computer for each Bot, suspended when idle.** `computers.mode: sandbox` gives every Bot its own
browser as a `Sandbox` from `kubernetes-sigs/agent-sandbox`, which is built for this workload: an
isolated, stateful, singleton pod with a stable identity and persistent storage. Suspending is one
field, and it keeps the volumes, so a computer comes back with its logins rather than signed out of
everything. `shared` stays the default and needs nothing installed in the cluster.

**The NetworkPolicy would have fenced the API off from its own work.** Its egress named DNS and the
bundled database and nothing else, so on a cluster that enforces policy the API could not have
reached a Bot's computer or, with a managed database, the database. Both are allowed now, and turning
the policy on with an external database and no rule for it is refused rather than shipped. Worth
knowing either way: EKS runs its CNI with `--enable-network-policy=false`, so a policy there installs,
looks right, and does nothing at all.

**A cluster with no controller is refused at install.** `computers.mode: sandbox` needs the
agent-sandbox CRD, and without it the install succeeds, every pod is healthy, and the deployment
looks finished until the first Bot asks for a browser. The chart reads the cluster and refuses,
naming the one command that fixes it.

**What decides a computer is idle is the audit trail, not the browser.** Asking the browser would
wake it, so every computer anything asked about would come back up and the bill would never fall.

**Durable work, claimed by whichever replica gets there first.** `work_items` plus
`select ... for update skip locked` and a lease: no coordinator, no leader election, and a replica
added is throughput added. The idle-computer culler is its first user; scheduled routines and
hand-offs between Bots are the other two, which is why it is written once rather than three times
slightly differently. A CronJob runs the sweep, because a timer in the API fires in every replica and
suspending a browser somebody just started using is not something to do five times.

**Which run of a computer this is, across a suspend.** A resumed browser counts snapshot
generations from one again, so a ref the model still holds from before the suspend would match a row
nothing has overwritten and the boundary would decide about an element on a page that no longer
exists. The first answer here used the node and the pod address, and resuming a real computer
disproved it: a suspended sandbox is very often rescheduled onto the same node and handed the same
address back, so both were identical across a suspend and resume and the check would have said "same
run" for the exact case it exists to catch. It reads the `Ready` condition's transition time instead,
which moves every time a computer starts serving again.

**Which run of a computer this is, on more than one replica.** `sessionOf` answered from a map in
the process that started the computer, which is right until there are two: the replica that took a
snapshot is usually not the one handling the click, and the second had nothing to answer with. An
unknown session means "no opinion" and skips the generation check, so on exactly the deployment
shape it was written for, the check that stops a ref from a replaced computer resolving against a
live one was silently absent. It now asks the supervisor when it does not know, by listing rather
than by ensuring, so asking never starts a computer that had stopped.

### A routing trail says why a message was not routed, not only that it was not

Every untagged message writes a `channel.routed` row, and that row carried `fallback: true` for two
completely different situations: the router answering honestly that no specialist was a confident
match, which is the feature working, and the router not answering at all, which is an endpoint that is
down. Both read identically, so a deployment whose router had stopped working looked like one whose
messages were simply hard to route.

That is not hypothetical. The intent router spent an unknown period 404'ing on every deployment that
set `OPENAI_BASE_URL`, because a `/v1` was appended to a URL that already had one. It was fixed in
0.0.3, whose own note says untagged messages "silently stopped being routed and nothing said why".

The row now carries `undecided`, naming the cause: `unreachable`, `unparsed`, `off-roster`,
`unconfident`, or `one-candidate` — and `null` when the router did decide. Named values rather than a
sentence, because the useful question is how often, and a count needs something to group by.

Two smaller corrections came with it. A message routed to the only coworker that can reach the system
it names kept that as its reason and threw the cause away, so a router that had been down for a week
produced rows reading like reach-based routing working as intended; the cause now survives that path.
And an answer containing no JSON at all — a model replying in prose — was recorded as the router
naming a coworker off the roster, which sends whoever reads it to look at their roster rather than at
the model. It is now reported as unparsed, which is what it is.

Nothing changes about where a message goes. Every routing decision is the same decision it was.

### Notion joins the connector catalogue

Notion is now a governed MCP connector, reached through Notion's own hosted server on the
catalogue's default transport, as the person asking — the same grant, policy and audit machinery
Google Drive already runs through. Unlike Drive, it ships both read and write tools from the start;
the writing ones are named in the catalogue, and an advertised tool absent from that list classifies
as a read — so reconciling the write-tool names against what Notion's hosted server actually calls
them, on the first Refresh tools, is required, not cosmetic. A tool the server never advertised at
all still classifies as a write, same as any other connector.

There is no client to register: this deployment introduces itself to Notion on first connect. That
shortens setup but does not finish it — unlike Drive, whose tool list is this codebase's own code,
Notion's tool list is an answer from Notion's hosted server, so a deployment has recorded none of it
until Refresh tools has run at least once; and, like every other connector, a Bot gets nothing until
its tools are granted to it. Setup is enable at `/admin/plugins/notion`, connect an account at
`/settings/connected-accounts`, refresh tools, then grant — a bulk **Grant tools…** dialog on
`/admin/plugins/notion` grants a batch of tools to a batch of Bots in one pass, one grant and one
audit row per Bot per tool. No migration.

### Refresh tokens rotate in place, and replicas take turns spending them

A vendor that rotates refresh tokens invalidates the one it just handed out, so two replicas racing
to use a stale token would have the loser refused, or worse: a rotating vendor's reuse detection can
read that as a stolen token and revoke the whole connection. Every plugin call that mints an access
token now locks the credential's vault row for the length of the exchange, so a second replica waits
rather than races, and the rotated token is written back in the same transaction that held the lock.
Nothing to configure; a connection just stops going stale under concurrent traffic.

### An MCP token is spent only by its own server, and only at the address it was given

Pointing a server at a credential is the one place this deployment takes a reference to a stored
secret rather than the secret itself. Everywhere else, the value was typed into the same request that
stores it: a Bot's key is minted from what an administrator pasted and the id it gets is nobody's to
choose. So this is the one field where which secret and which address could be made to disagree, and
the add settles the disagreement by spending the credential: the tool refresh runs before the call
returns and sends what it decrypts to the URL from that same request.

Two ways they could disagree, and both are now refused. A server could be pointed at any `mcp`
credential in the vault, including one minted for a different vendor, so a token given to one server
was deliverable to another. And re-adding a server with a different URL rewrote the address while
keeping the credential, so the same token could be sent somewhere else entirely with no
cross-server trick at all: the token really did belong to that server, and only the address moved.

The second is why the first was not enough on its own. A credential now has to belong to the server
it is attached to, and a server that already holds one cannot be re-added at a different address.
Correcting a title or retrying an interrupted add sends the same URL and is unaffected. A server
holding no credential can still be re-addressed, because there is nothing to misdirect. Moving a
server that does hold one means removing it and adding it again with the token the new address is
meant to have, which is the honest description of what has happened anyway.

This matters more than "an administrator could misconfigure something". A stored credential cannot
be read back by anybody, by design: the credentials screen answers that a credential exists and
never what it is. These two shapes were the way around that, so a deployment where somebody has
used them should treat the credentials involved as disclosed and rotate them.

A token also stops outliving the server it was minted for. Re-adding a server without naming a
credential used to clear the pointer while leaving the credential live, and removing a server retires
its token by reading it off that pointer, so a cleared one meant the token survived its server and
could be attached to a freshly created one at any address, where there was no longer a stored address
to compare against. Three ordinary acts in a row and the binding above stopped meaning anything. The
pointer now survives a re-add that names none, removal therefore finds and retires it, and a retired
credential is refused rather than quietly attached to fail on its next call.

Curated servers keep working as they did. Their URL comes from the catalogue rather than the
request, and a per-instance hostname is matched against the vendor's own anchored pattern before
anything is stored, so re-adding one cannot point it at an address of the caller's choosing.

### A configured egress proxy reaches the browser that uses it

`EGRESS_PROXY_DEFAULT` and `EGRESS_PROXY_<BOT>` were documented as the way to give a Bot a stable
outbound address, and Compose passed neither to anything. `docker-compose.yml` named no egress
variable and had no `env_file`, so the shared computer resolved every Bot to no proxy and went out
directly, and under the supervisor the same emptiness meant there was nothing to forward into the
computers it creates.

The failure was silent, which for a setting whose purpose is to give a security team a per-Bot
address for network rules is the worst of the available failures. The stack started, the browser
left by the host, and the Computers screen reported "Leaves directly" because it was reading the
same empty environment.

They now live in `egress.env`, which both the computer and the supervisor are given. A file rather
than more `environment:` entries because `EGRESS_PROXY_<BOT>` is derived from a Bot's id and there
is no fixed set of names to list; a file of its own rather than `.env` because that one holds the
deployment's secrets and the container running a browser and a Bot's shell is deliberately not
given them. It is optional, so a deployment with no proxy is unchanged, and gitignored, because a
proxy URL can carry a password.

**Move these two out of `.env` and into `egress.env`.** In `.env` they reach no process.

### Screens without a conversation stop polling for a Bot that does not exist

Every surface asks which components its Bot holds, and asks again every few seconds so a revoked
grant leaves an open conversation quickly. The Bot it asked about was whichever one the surface
declared — and on a screen with no conversation at all, that was the placeholder id the routing
holder falls back to, which no package registers and the server answers 404 for. An admin page left
open polled a guaranteed miss every five seconds, indefinitely.

Nothing looked wrong. The screen rendered, because an absent grant list and an empty one draw the
same. The cost was the noise: a request log where the same 404 repeats forever is one where the 404
that matters is invisible.

The grant queries now wait for a surface to declare a real Bot, and simply do not run while the
placeholder holds. Conversation surfaces — the Bot page, channels — declare one and are unchanged.

### A rule can be tested against history before it is saved

A boundary was written blind: an administrator typed a CEL rule, saved it, and learned what it
actually matches from the refusals it produced in production. The trail already records every judged
computer action with the same facts the gateway judged it on, so the question "what would this rule
have done" had an answer nobody could ask.

The Boundaries page now has **Test first** beside **Add rule**. The candidate — the current policy
plus the drafted rule — is replayed over recent recorded actions, and the reply names each one it
would have decided differently and the rule that would have decided it. Nothing is saved and nothing
is decided; no audit row is written, because no action was permitted or refused.

Replay, not simulation: the context is rebuilt from the audit row exactly as the gateway built it at
decision time, through the same helpers, so a rule behaves here as it will behave live. The scan is
bounded and biased to recency, and the reply says how many rows it covered.

### A browser refusal names the element again

Every browser context carries a neutral all-empty `mcp` object, so a rule naming `mcp.effect`
evaluates to false instead of throwing. The refusal copy keyed on that object being present rather
than on its contents, so every live browser refusal took the tool-call branch and read
":  on  is blocked" — two empty strings where the element and the page belonged. The tests passed,
because their contexts omitted the field the gateway always attaches.

The branch now keys on the server and tool being named, which a real tool call always has. A refused
click reads "“Submit order” on shop.example is blocked by the rule ..." again, which is what the Bot
relays to the person asking.

### Knowledge searches instead of guessing

A package can say which of its skills each coworker gets, and the fintech example gives Knowledge the
four document skills it ships.

Knowledge is one of three coworkers in the box, described as answering company questions and citing
sources. The skills that would let it do that were seeded attached to nobody, so every clone started
with them paired to no Bot: the per-run narrowing that skills exist for was switched off until
somebody opened the Skills page and made the pairing by hand, in each deployment, again after each
new connector. The pairing belongs with the package, which wrote both files and knows which coworker
it meant them for.

THIS GRANTS NOTHING, which is what makes it safe to seed. A skill is an instruction; what a Bot may
call is its grants, and the offer each run is the intersection of the two. A skill naming a tool its
Bot does not hold loads nothing. Seeding an MCP grant would be the opposite, because those reach a
person's own account, so those stay an administrator's decision and are untouched here.

A redeploy takes back only what the package gave. Grants it made carry `tenant-package`, and a grant
an administrator made through the Skills page keeps their name and survives, because a deploy quietly
undoing a deliberate decision is the kind of change nobody traces back to the deploy that caused it.
A coworker naming a skill its package does not ship is refused at load rather than dropped, the same
as a channel naming an agent that is not there: a typo that silently attaches nothing looks exactly
like working.

### A Bot's computer is no longer on the same network as the database

Compose declared no networks, so every service shared one and reached the others by service name.
One of those services is the container a Bot's shell runs in, and another is PostgreSQL, whose
username and password are in the same file. A shell reaches whatever its container reaches, so a Bot
could open `postgres:5432` and authenticate: the audit trail, the policy store and the agent tables,
from the one container whose job is to run what a Bot asks for. The role Compose creates is the
instance owner, so the trail's append-only trigger was no defence either, being something its owner
can drop.

PostgreSQL and `migrate`, the only service that reaches it by name, are now on a `data` network of
their own. Everything else stays where it was. Nothing changes for a deployment that runs the API
server on the host, which reaches the database through the published port and never used the shared
network for it. **A deployment that runs the server inside Compose has to join that service to both
networks**, which is the one place the two are meant to meet.

The published port is now on loopback, as every other port in that file already was. Taking the
database off the Bots' network removes the name, not the address: a container's default gateway is
the host, and a port published on every interface answers there. From inside the computer container,
the gateway on `5432` accepted a connection and began authenticating as `openbot` on `openbot`, with
the password in the same file. **A deployment that reached the database from another machine over
this port has to reach it another way**, which is what publishing it on every interface was doing.

This does not reach back in time. A deployment that has been running with the two on one network
should assume a Bot could have read or written the database, and look at the trail with that in
mind.

### A credential in an MCP server address is refused in the query and the fragment too

Refusing `https://user:token@vendor.example/mcp` closed the userinfo spelling of a credential in the
address and left the two obvious ones open. `?token=`, `?api_key=` and their neighbours were still
accepted, and the address is stored and named in the trail exactly as given: audit redaction keys on
the field name, `url` is not a sensitive one, so the secret was written to `mcp_servers` and to an
append-only audit row in clear text. That is the same disclosure the userinfo rule exists to prevent,
one character away.

A parameter whose name reads as a credential is now refused, in the query string and in the fragment,
and the refusal points at the token field without repeating what was typed. The name is read rather
than matched against a list, so `?auth_token=`, `?x-api-key=` and `?X-Amz-Signature=` are refused
alongside `?token=`: a rule that only catches the spellings somebody thought of reads as a guard
while behaving like a gap. The test is on the parameter name rather than on the presence of a query,
because vendors route and version with parameters and a floor that refused every one of them would
be one an operator works around instead of with. `https://mcp.example.com/mcp?workspace=acme&version=2`
is unaffected, and so is an ordinary fragment. A credential written into the *path* is still
accepted: it is indistinguishable from a route, and at least one hosted provider addresses servers
that way. **A deployment where somebody has put a credential in an address should treat it as
disclosed and rotate it**, for the same reason as before: the audit row cannot be deleted.

`metadata.goog` is refused too. It is Google's own short name for the metadata server, published
beside `metadata.google.internal`, and it carries a dot and none of the suffixes this check lists, so
it read as an ordinary vendor name. The long spelling was only ever refused incidentally, by the
`.internal` rule. Both are now named, so the address this check was written for is refused on purpose
rather than by luck.

### A curated MCP server is pointed at its own kind of credential too

Adding a server by URL was made to check which credential it is being pointed at. Adding one from the
catalogue, the other half of the same screen, took the same field from the same request and stored it
unread, so a credential of any kind could be attached to a curated server and spent by the refresh
that runs before the add returns.

Worth being plain about the reach, because it is narrower than the path beside it. The column is a
foreign key, so an id naming nothing was already refused by the database, and the one entry in the
catalogue is reached with each person's own Google account, whose OAuth client is registered through
its own call and sent to an address pinned in code. Nothing could be delivered to an address a caller
chose. What was reachable was a credential of the wrong kind being accepted and spent on behalf of
somebody who never agreed to it, and a malformed id arriving as a database error rather than as a
refusal.

The rule now comes from the entry: a server the deployment holds one token for takes that token, and
a server answered as the person asking takes no credential when it is added, because its client
arrives through the call that mints it. Both add paths ask the same question in the same words, so a
credential that does not exist and one of the wrong kind are still refused identically and the
endpoint cannot be used to ask which ids are real. Adding a curated server the way the admin screen
does is unchanged.

Adding a curated server that is already there no longer clears the credential it points at. The
column holds the OAuth client that registering one put there, and re-adding the server to change an
instance host said nothing about that client, but cleared it anyway: the credential row was left
behind with nothing pointing at it and nothing to revoke it, and everybody who had connected their
account was told the deployment has no client registered. A re-add that names no credential now
leaves the one that is there alone.

### Name the private addresses an agent may live at

Refusing `AGENT_COMPUTER_ALLOW_PRIVATE_HOSTS` in production closed a hole and took something with
it: bring your own agent is a headline capability, a company's own agent legitimately lives at an
internal address, and the only way to reach one was to lift the floor for everything. Telling people
to set that flag is exactly the advice that made it dangerous.

`AGENT_ENDPOINT_ALLOWED_HOSTS` names addresses instead. A comma-separated list of hosts, each
optionally with a port: `agents.internal` covers any port on that host, `10.0.0.42:9000` pins that
one. A deployment sets this and leaves the floor where it is.

It is narrow on purpose:

- **Agent endpoints only.** Browsing is not widened. A page can steer a Bot somewhere; an operator
  naming an address they run is a different act from a Bot following a link to it.
- **Exact matching.** No wildcards and no suffixes. A list written with a `*`, or written as URLs, is
  refused at startup with the entry named, rather than quietly never matching.
- **The never-allowed addresses stay never-allowed.** Cloud metadata is refused before the private
  rule is reached, so naming it changes nothing.
- **Every hop, not just the first.** A named address is reachable wherever it appears and an unnamed
  one is refused wherever it appears, so a redirect is not a way around registration.

Unset means none, which is what every deployment has today.

### A custom MCP server can only be pointed at its own token

Adding an MCP server by URL takes a credential id alongside the address, and the add is what spends
it: the tool refresh that runs before the call returns decrypts whatever that id names and sends it
to the address in the same request. Nothing checked which credential it was, so an administrator
could name any row in the vault, including one person's connector token, and have that person's
token delivered in clear text to an address of the administrator's choosing, before any Bot or grant
was involved. The credentials screen lists every row's id and, for a connector token, the person it
belongs to, so choosing one was a single read.

A custom server now has to be pointed at a credential of its own kind, the deployment's token for
that server. A person's connector token and the deployment's OAuth client are both refused, for the
same reason `POST /api/admin/credentials` already refuses to create either by hand: spending one
here uses a credential on behalf of somebody who never agreed to it. A credential that does not
exist is refused in the same words as one of the wrong kind, so the endpoint cannot be used to ask
which ids are real.

The field is unchanged for the case it exists for, and nothing changes for a server added through
the admin screen, which mints a token and points at the one it just made. If a deployment has a
custom server pointing at a credential of another kind, adding it again will now be refused, and the
answer is to give the server its own token.

### A failed action is recorded the same way it was decided

An action the policy allowed and the computer then failed is recorded twice, once for the decision
and once for the outcome, so the trail can tell an action that happened from one that was permitted
and did not. The second row was leaving out the command and the key that the first one carried.

A shell command that failed part-way therefore said a Bot had run something without saying what, in
the row somebody reading an incident reaches for first. The same omission picked the wrong element
branch, so that row also claimed the command had been looked for in the page snapshot and not found
— a page element a shell call never had. A failed file write kept its path throughout and is
unchanged.

Both rows now carry the same subject. Nothing about the boundary moves: the policy decided on a
complete context before and after, and no action is permitted that was not permitted before.

### Upgrading

**A deployment that sets `AGENT_COMPUTER_ALLOW_PRIVATE_HOSTS=true` with `NODE_ENV=production` no
longer starts.** Remove the line and it starts again. Nothing else needs changing, and a deployment
that never set it is unaffected.

The switch lets a Bot reach addresses inside the deployment's own network — `10.0.0.5`,
`192.168.1.1`, `127.0.0.1:5432`, a link-local address — and it does that in two places, not one:
browsing, and the endpoint a Bot may be registered against. It exists for a laptop, where the
services a Bot is asked to look at are the ones running beside it.

The reason this is a refusal rather than a warning is how a deployment came to have it. `.env.example`
shipped the line on, and copying that file is the ordinary way an environment gets filled in, so the
path to a hosted deployment reaching its own network was not forgetting to set something, it was
inheriting something. It now ships commented out, which means a laptop that wants the old behaviour
uncomments it and everything else arrives without it. Under any other `NODE_ENV` the switch works
exactly as before, with a warning at boot saying it does not travel.

**The one-container image shipped with the switch on, and no longer does.** It set both
`AGENT_COMPUTER_ALLOW_PRIVATE_HOSTS=true` and `NODE_ENV=production`, so the image really did run
with private-host browsing enabled. Two things that worked there stop: a Bot browsing a private
address such as an intranet page, and registering a coworker at a private endpoint like
`http://10.0.0.20:8000/ag-ui`. Because the image bakes in `NODE_ENV=production`, there is no
override — a deployment that needs either of those wants the compose setup or its own image rather
than the all-in-one. The image continues to start, and everything else in it is unchanged.

The cloud metadata addresses — `169.254.169.254`, `metadata.google.internal`, and the IPv6 and
NAT64 spellings of them — were refused whatever this switch said, before and after. That floor has
not moved. What changed is that it is no longer the only thing left standing in a production
deployment that copied the example.

### The supervisor answers on loopback, not on every address the host has

The supervisor's port was published without an interface in front of it, so it bound every address
the machine had and answered anything that could route to it. This is the service that holds the
Docker socket, so reaching it is root on the host by way of four verbs, and `SUPERVISOR_TOKEN` is a
shared secret rather than a network boundary. The documentation already said not to expose it
outside the deployment network; the compose file did.

It is now published on `127.0.0.1`, like the computer's own port and the two Bots'. If you reach the
supervisor from another machine, that stops working and it was the thing worth stopping: put the
caller on the host, or run the server inside the compose network, where it reaches the supervisor as
`supervisor:4300` and never uses the published mapping at all. `SUPERVISOR_PORT` still chooses the
host port.

Nothing changes for a default deployment. `scripts/start.sh` already reached it on `localhost`.

### An agent's address is checked where it ends up, not only where it starts

`checkAgentEndpoint` decides whether this deployment will dial an address, and the request was then
handed to a fetch that followed redirects. The checked address and the dialled address were the same
address only while nobody redirected. An agent answering `307 Location: http://169.254.169.254/` put
the server on its own cloud metadata endpoint, on every run rather than once.

Every hop is now checked before it is followed, capped at three. Redirects are still followed,
because a deployment that puts its agent behind one has done nothing wrong, and each destination has
to be somewhere registering it directly would have been allowed to reach. The stored address is
checked before it is dialled too, which is the one address a check reading only `Location` headers
never looked at.

A hop that leaves the host the request was authorised for arrives with nothing that proves who we
are. The customer's key was given to us for their host, and this deployment's signed run assertion
names the Bot and the person and can spend their grants, so both stop at that boundary and do not
come back if the chain returns. A scheme upgrade to the same host and port keeps them.

Refusals are now on the audit trail as `agent.dial_refused`, with the address and the reason. A
refused run already told the person what happened; nothing told the deployment, and an agent that
has quietly started redirecting somewhere it should not is worth being able to count.

### A connector says which of its granted tools it no longer offers

A grant names `serverId/toolName`, and a Bot is told about a tool only when the grant and the vendor's
current tool list agree — so a grant on a tool the vendor has stopped listing reaches no model. That
is a property of what the vendor advertises today rather than of the grant, and nothing said it was
happening: the plugins page built its grant list from the advertised tools, so such a grant appeared
nowhere at all. The one screen an administrator reads to answer "what may this Bot do" was quietly
leaving some of the answer out.

A connector's page now has a "Held but not offered" section listing them, with how many Bots hold
each, and a refresh that leaves any behind writes an audit row naming the refs and the Bots. The
grants themselves are untouched: a tool the vendor starts listing again is offered again, and revoking
stays a decision somebody makes rather than a side effect of a vendor's bad afternoon.

Nothing changes for a connector whose grants all match its tool list, which is the normal case — the
section is not drawn and no row is written.

### Opening a new chat no longer logs a server error

A thread id is minted before the thread exists — the platform creates it on the first run — so reading
history on a brand-new conversation asks about a thread nothing has heard of yet. The platform answered
404, the runtime reported that as `500 Failed to fetch thread messages`, and every new chat left one in
the log with a stack trace behind it. Nothing was visibly broken, because the browser only reads a
history it got a 200 for; what was missing was any way to tell a thread that does not exist yet from a
history store that is down.

A thread the platform does not have now reads as having no messages. A 404 and only a 404: a 500 stays
a 500, because an outage answered with an empty history would tell the browser the conversation is gone
and invite somebody to start it over.

### Reconnecting a live screen no longer stops the screen you just reconnected

A Bot's screen allows one viewer, and opening a second `/stream` replaces the first. The replaced
socket is left open, because it belongs to a client that may still be using it, so on an ordinary
reconnect, where the browser opens the new connection before dropping the old one, the old socket
closed after the new one was already casting. Closing it stopped the session's viewer without asking
whether the closing socket was the one casting, so it stopped the replacement.

Both halves were silent. The screen stopped updating, and anything typed afterwards was dropped
without a word, because the input path looks for a viewer before it looks for anything it can report.

A close now stops casting only when the socket closing is the one that was casting.

### A sidebar channel row can be pinned or deleted

Right-click on a channel in the sidebar and a menu opens with two entries: Pin channel and Delete
channel.

Pin is held per member rather than per channel, so pinning one holds it at the top of your own
roster — newest first among pinned channels — and leaves every other member's roster unaffected.

Delete is confirmed in a dialog first, and it is soft. The channel disappears from every member's
roster and from a direct fetch of it, while the row, its transcript, and its Intelligence thread all
survive. That disappearance is live, not just on next load: every member's open tabs drop the row as
the delete lands, and a tab parked on the channel itself is sent home. The deletion is audited as its
own `channel.deleted` row. A channel the deployment package defines is refused, with the reason
named. Recovery today is clearing `channels.deleted_at` in the database directly; there is no restore
control in the product.

The deployment gains two nullable columns, via migration `0016`.

### An MCP server address that points inside the deployment is refused in three more spellings

Adding an MCP server by URL is checked before the address is stored, because that form is otherwise a
way to point the deployment at its own network. The check compared the literal hostname, and three
spellings of an address it means to refuse were getting through.

A trailing dot is the root-anchored form of the same name and reaches the same place, but it changed
the string enough that every rule missed it, so `https://localhost./`, `https://printer.local./` and
`https://metadata.google.internal./` were all accepted. `kubernetes.default.svc`, which is how a
service is addressed from inside a cluster, carries dots and none of the listed suffixes, so it read
as an ordinary vendor name.

The third is worth acting on rather than just noting. A credential typed into the address itself,
`https://user:token@vendor.example/mcp`, was accepted, and the address is stored and named in the
trail as given. Audit redaction works on field names and `url` is not one of the sensitive ones, so
the token was written to `mcp_servers` and to an audit row in clear text. The trail is append-only by
design, so that row cannot be deleted afterwards: **a deployment where somebody has done this should
treat that credential as disclosed and rotate it.** The address field now refuses a credential and
points at the token field instead.

A deployment that reaches its MCP servers by ordinary vendor hostnames sees no difference.

### One unreadable turn no longer takes a whole conversation down

Restoring a thread cast whatever the history store held straight to messages and handed it to the
transcript. A turn stored in a different shape — a tool call written `{id, name, args}` rather than
AG-UI's `{id, type: "function", function: …}`, which interrupted runs have produced — reached a
renderer that read `toolCall.function.arguments` and threw, so a single bad turn made the whole
conversation unopenable rather than that one message unreadable.

Each stored turn is now parsed against the schema AG-UI ships, and one that does not parse is left
out instead of being drawn. Checked where history enters the app rather than in one renderer, so
every surface that reads a transcript is covered by the same check.

**A turn that is left out is said out loud.** The conversation shows a line above it naming how many
earlier messages could not be read, because a record people read back must not have a hole in it that
nothing accounts for — a turn that silently disappears reads as one that was never sent. Multimodal
content and every well-formed tool call are unaffected, and a history that cannot be read at all
still opens the composer rather than blocking it.

### Refreshing no longer flashes white before the theme arrives

A person with the dark theme selected saw a white frame on every reload. The stored preference was
read early enough, but it was applied one paint too late: the browser had already drawn a frame
against the light palette by the time the app got to it. The document now decides its theme before
anything is drawn.

The browser was also drawing its own surfaces — scrollbars, form controls, the overscroll area —
light under a dark app, for the whole session rather than for a frame. Both themes now declare which
one they are, so those match too.

No configuration changes and nothing is stored differently; a deployment that was already on the
light theme sees no difference at all.

### `start.sh` refuses a port that answers but is not OpenBot

The startup checks asked whether a port answered, and treated that as proof the port belonged to this
stack. Those are not the same claim. Any single-page app serves its index.html for every path it does
not recognise, so an unrelated dashboard on a default port answers `200` to `/api/capabilities` as
readily as this server does.

The cost was not a wrong answer, it was a wrong answer three stages later. `require_free_or_ours`
reported "already up", so the server was never started; `wait_for` then printed a green
"server ready"; and the run failed at stage 3 inside `json.loads`, parsing that stranger's HTML. The
error names `char 0`, which reads like an empty response rather than a `<`, so the visible symptom
pointed nowhere near the port.

Each surface is now asked for something only it can produce: a `licenseStatus` field for the server,
its own `<title>` for the app, `/health` for the compose services. When a check gives up it says
whether the process failed to start or the port belongs to something else.

The root cause was in `.env.example`, and is fixed there too. The server reads `PORT`, this script
reads `SERVER_PORT`, `docs/configuration.md` documents `SERVER_PORT` as the setting, and only `PORT`
shipped. Moving the server by editing that one line left the script still looking at 3001. Both names
are now present, next to each other, saying they have to agree.

**A run may now stop where it used to continue.** That is the point: it stops at the port that is
wrong, naming it, rather than several steps later on a parse error.

### `docker compose up -d` configures the same stack `scripts/start.sh` does

`SUPERVISOR_TOKEN` and `COMPUTER_TOKEN` defaulted to the empty string in `docker-compose.yml`, so
which stack you got depended on how you brought it up. `scripts/start.sh` resolves both to their
`openbot-dev-*` defaults and exports them before calling compose. A plain `docker compose up -d` —
which this project's own shutdown notes tell you to use — passed an empty string instead.

`agent-computer` refuses to start without one, so that half failed loudly. The supervisor half was
the quiet one: the server kept the token it started with while the supervisor held an empty string,
and every call between them was refused at the door.

Both now carry the same defaults `start.sh` applies, as `COMPUTER_IMAGE` already did two lines down.
A value set in `.env` still wins, and a deployment should set one.

## 0.0.4

### A click citing a ref this deployment cannot resolve is refused

A Bot acts on a page by citing a ref from a snapshot, and the server turns that ref back into the
element before the boundary judges it. When the lookup failed, the action went ahead anyway with the
element half of the decision left empty — so a rule like "never click anything named submit" was not
declining to match, it was never shown the element, the shipped default permitted, and the click
landed on whatever that ref points at now.

The computer's own staleness check does not cover this. It compares a citation against its own
counter, so it catches the cases where the two disagree; the case that bites is the one where the
computer is content and only this deployment is out of step, which is what restarting a computer
under a stored snapshot leaves behind. The same click on the same button under the same policy was
refused before a redeploy and carried out after it.

A citation this server holds a snapshot for and cannot resolve is now refused, and the person is told
to take a fresh snapshot. Actions that name no element — scrolling, a page-level keypress, a shell
call, a file read — are untouched, and a computer this deployment holds no snapshot for still has its
citation forwarded, because there it is the only party that can answer. The refusal is raised after
the decision row is written, so an action somebody tried to take still appears on the trail.

**A deployment may see refusals it did not see before.** That is the point: those are the actions that
were being carried out without the boundary seeing what they touched. A Bot that meets one takes a
fresh snapshot and continues.

### A package ships its skills, so tool selection works on a clone

Tool selection narrows a Bot's tools to the ones its matching skills declare, and a deployment starts
with no skills at all. There was no `skills.yaml`, nothing seeded any, and nothing ever created one
— so on every fresh clone there was nothing to match against and the narrowing never switched on.
Left to a screen it would have stayed that way until somebody sat down and mapped tools to skills by
hand, in each deployment, again after each new connector.

A tenant package may now carry `skills.yaml`. Each skill has a slug, a title, a summary, its
instructions, and the `serverId/toolName` refs it needs. They are seeded on boot as deployment
skills, everybody sees them in the `/` menu, and connecting a connector is the only step left.

`skills.yaml` is optional, so every existing package loads unchanged and ships no skills. A package
may declare tools for a connector nobody has added: an unknown ref sits inert, because the offer is
still intersected with the Bot's grants. Naming a tool in a package grants nothing, exactly as
before.

A skill somebody wrote in the deployment keeps its name. If a package ships a slug a person already
took, theirs stands, the package loses that one, and the deployment starts — a name is not worth
refusing to boot over.

The example package ships four: `/find-a-document`, `/whats-changed`, `/who-owns-this` and
`/check-a-claim`.

### The tools a skill needs can be picked where the skill is written

A package's skills arrive with their tools declared. A skill somebody writes here could not: the
`tools` field existed on the save endpoint and on no screen, so a skill written in the product declared
nothing, and the only way to change that was to call the API by hand. Writing or editing a skill now
lists the tools of every connected server, grouped by server, with the ones that change something
marked.

Picking a tool here is not granting it. The offer is still intersected with what the Bot was granted,
so a skill naming a tool its Bot does not hold selects the skill and loads nothing — which is why
anybody may write a skill while connecting a server stays an administrator's decision. The screen says
so, next to the choice.

A tool the skill names that no connected server offers is shown too, under its own heading, rather
than left out. A package ships skills declaring tools for connectors nobody has added yet, and a
skill outlives the server it was written against, so a screen that drew only what matched was
stating part of the declaration as though it were all of it.

## 0.0.3

### A Bot is offered the tools its message needs, not every tool it holds

A model chooses the right tool reliably out of about ten and unreliably out of thirty, and it fails
quietly: it calls a plausible neighbour, or calls nothing and answers from what it already knew. Two
connectors is enough to cross that line, so a Bot holding more than twelve tools is now offered, for
each run, the tools of the skills that match the message.

Skills already declare the tools they need. That declaration is now what the offer is built from:
the deployment asks its own model which skills a message needs, and the Bot gets those skills' tools
plus every granted tool no skill has claimed. Nothing here can widen a Bot: the offer is intersected
with the grants, so naming a tool in a skill still grants nobody anything.

Nothing changes for a deployment that has not declared tools on any skill, or whose Bots hold twelve
tools or fewer. Those Bots are built exactly as before, with no extra model call.

There is a new audit event, `mcp.tools_discovered`, written before the run. It says how many tools
were offered out of how many granted, and why: the skills chosen, or that nothing was declared, or
that the choice could not be made. It answers "why did it call that", and the harder question, "why
did it not call anything at all" — which until now left no trace.

### The intent router works again behind a gateway

`OPENAI_BASE_URL` is documented ending in `/v1`, and the router appended `/v1/chat/completions` to
it, so every call went to `/v1/v1/chat/completions` and 404'd. The router reads a failure as "not
sure" and falls back to the default coworker, so on any deployment that set the variable — a
gateway, a proxy, a self-hosted model, which is the only reason to set it — untagged messages
silently stopped being routed and nothing said why. The version segment is now added only when the
configured URL does not already carry one.

## 0.0.2

### Upgrading

`AGENT_TOOL_TOKEN` is generated for you on a laptop. `scripts/start.sh` mints one and writes it to
`.env`, the way it already did for `MANAGED_AGENT_TOKEN`. Without it no Bot could call a tool back
through the deployment, which is the correct default for a deployment and made every MCP tool dead
on arrival on a fresh clone. A value already set is kept, and `.env.example` still ships it empty,
so a deployment not using `start.sh` is unchanged and still fails closed.

`start.sh` also stops skipping work for services that are already answering. A Bot container is now
handed to `docker compose` on every run and the server is restarted when this run minted a secret,
because answering says a process is alive and not that it still agrees with the deployment. The cost
is that a run which rebuilds an image recreates the Bot containers, about five seconds; `supervisor`
already behaved this way.

Two configurations now refuse to start:

- A provider configured with no `INITIAL_ADMIN_EMAILS`. Set it to at least one address.
- No provider at all and no `OPENBOT_SINGLE_USER=true`. Configure a provider, or set that to say you
  meant a deployment where every visitor is one administrator. This no longer depends on `NODE_ENV`,
  which is unset by default and so let exactly the dangerous case through. A deployment already
  running open needs the line added before it will start again.

Registering an OpenID Connect provider needs every host in its discovery document in
`TRUSTED_ORIGINS`, not only the issuer. Better Auth 1.7 checks each endpoint it finds, so a Google
issuer also needs `oauth2.googleapis.com` and `openidconnect.googleapis.com`. Registration is
refused with the untrusted host named.

A Bot id may now contain only letters, digits, hyphen and underscore, and must start with a letter or
digit. The same rule container and volume names have always followed. A deployment whose
`COMPUTER_BOT_ID` breaks it refuses to start and says so, rather than answering 400 to everything.

`AUDIT_RETENTION_DAYS` is new and unset, which keeps the audit trail forever, as before. Set it to a
whole number of days to have old rows removed.

The local document index and the old connector tables are dropped by migration. `documents`,
`chunks`, `document_acls` and the four connector-bookkeeping tables are removed and their rows go
with them; this cannot be rolled back. A deployment that had been syncing into the local index loses
that copy, which is the point: answering now goes through a live system's own search.

**An MCP server pointed at a credential that no longer exists loses the pointer.** `mcp_servers`
now names its credential with a real foreign key, where the column was `text` against a `uuid`
primary key with nothing checking it — so a deployment is allowed to be holding a pointer to a vault
row that was deleted underneath it, and the screens read as though the server were still configured.
The migration clears those before adding the key, because it cannot add it otherwise. If this
happens, that connector correctly reports having no credential and an administrator registers it
again; nothing else is affected, and a deployment with no such pointer sees nothing.

**The old Google Drive connector is gone, and it is not the new one renamed.** It configured a
service account with domain impersonation and had the worker sync documents into a local pgvector
index guarded by our own ACL rows, so every person got the same answer computed from what one
credential could see, and revoking somebody's access left a cached copy of their documents behind.
`/admin/connectors` and its two screens, the connector catalogue and admin service, the sync
persistence and the worker's connector runner have all been removed. A deployment that was syncing
this way stops syncing and should enable the new connector at `/admin/plugins/google-drive`, where
each person connects their own account.

`knowledge.yaml` is still parsed and still refused when malformed, because it is part of the
deployment-package contract. Its `sources:` are now read by nothing.
`MANAGED_AGENT_AG_UI_URL` is no longer required to start. The one-container image does not carry a
Bot, so requiring it registered the shipped Risk Analyst against a host that was not there and every
conversation with it failed. Leave it unset for that image. A laptop `scripts/start.sh` still points
it at `agent-langgraph`. A URL with no `MANAGED_AGENT_TOKEN` still refuses to start; a leftover
token with no URL is ignored.

A `.env` copied from an older `.env.example` still has `MANAGED_AGENT_AG_UI_URL=http://localhost:4201/ag-ui`.
Unset it before `docker run --env-file .env`, or the coworker comes back.
The built-in Bot refuses to start without `OPENAI_API_KEY`. It used to start, report healthy, and
then fail every conversation, so a missing key looked like a working deployment. The LangGraph Bot
already refused the same way.

Sessions survive and nobody signs in again.

### Changed

- **This deployment does not search documents itself.** A Bot answers from a live system by calling
  that system's own search as the person asking, so the vendor decides what they may see and there is
  no second copy of anybody's documents here to keep in step, to secure, or to leave behind when
  somebody is removed. The local index that was being filled — `documents`, `chunks` and
  `document_acls` — and the connector that filled it have both been dropped. Retrieval over
  a copy of a customer's corpus is not a thing OpenBot does.

### Added
- **A skill can say which tools it needs.** `POST /api/plugins/skills` takes a `tools` list of
  `serverId/toolName` references, stored against the skill and returned with it. This is the unit
  tool retrieval will select over: a model picks a skill from its summary, and the skill says
  what to load. **It grants nothing.** A skill naming a tool a Bot was never granted still cannot
  call it, which is what keeps writing a skill open to anybody rather than to administrators
  only. A reference naming no tool this deployment has seen is refused when the skill is saved,
  so a typo is an error where it was written. Leaving the field out of a save leaves whatever was
  declared before, so nothing that predates it clears a declaration; sending an empty list is how
  a skill stops asking. Nothing consumes these yet — selection is the next piece, and until it
  lands a deployment behaves exactly as before.
- **A message with no `@` goes to the coworker it is for.** Typing without naming anyone used to
  reach the default coworker; to get a specialist you had to `@` them. Now an untagged message is
  routed to the coworker whose purpose matches it, chosen against each coworker's own description by
  the deployment's own model, before the channel is pinned. It is named, not silent: the channel
  header is the coworker it went to, and a `channel.routed` row records the choice, the reason, and
  the candidates it chose between (never the message itself). `@` still wins as an explicit override
  and skips routing entirely. If the router is uncertain or unreachable, it falls back to the same
  default the composer always used, and says so, rather than misroute or drop.

- **A Bot can answer from Google Drive, as the person asking.** Ask a Bot a question whose answer is
  in a document and it answers from the live file rather than from an index, citing a link that opens
  it. A Bot granted these tools reads Drive on the asker's own grant, so two people asking the same
  question get the answers their own accounts can see, and neither sees the other's documents.
  Read-only: the scope requested is `drive.readonly`, so a write is refused by Google before this
  deployment has to. Nothing is cached — the refresh token is stored and an access token is minted
  per call, so revoking access at Google takes effect on the next one rather than when a cache
  expires.

  Setting it up takes two people and neither can do the other's half. An administrator registers a
  Google Cloud OAuth client and enables the connector at `/admin/plugins/google-drive`; each person
  then connects their own account, and there is deliberately no endpoint for an administrator to
  connect one on somebody's behalf. The redirect URI has to match what is registered character for
  character, and the connector page states the exact string to paste, because a mismatch fails at
  Google with a message that never mentions OpenBot. See
  [docs/plugins/google-drive.md](docs/plugins/google-drive.md) for the whole setup and for what each
  failure means.

  **Disconnecting is not built yet.** The account page says so and points at Google's own third-party
  access settings, which is what withdraws it today.
- **Each tool a connector offers has its own screen**, at `/admin/plugins/<connector>/tools/<tool>`,
  with a switch per Bot. The connector page previously drew a button per Bot inside every tool row,
  which is a control per Bot per tool stacked in one list, and grew without bound as Bots were added.
- **Connected accounts**, at `/settings/connected-accounts`. What a Bot may read as you, and the
  scope the vendor actually granted rather than the one that was asked for.
- **A tool result that found nothing says so.** An empty result used to reach the model as an empty
  string, which reads as "the tool had nothing to say" rather than "there is nothing there" — and a
  model closes that gap from memory, which for a knowledge connector is the failure worth preventing.
- **The shipped Knowledge Bot answers from the tools it has.** Its instructions in
  `examples/fintech` told it to say no source was connected, which was honest when none could be:
  the connector this replaces had been removed and nothing had taken its place. With a connector
  granted it became the opposite of honest — the Bot called a tool, was handed a file listing, and
  said it had no access anyway. It now reports what its tools return, says so plainly when it has no
  tool or a tool reports a problem, and does neither of the two things worth forbidding: answering
  from its own memory as though it came from a source, or claiming to lack access to something a tool
  has just returned. A deployment with its own tenant package is unaffected.
- **`mcp.call_failed`.** A call this deployment permitted and the vendor did not complete now leaves
  a row of its own, carrying the vendor's own sentence. `mcp.call_succeeded` was written before the
  network call rather than after, so a call that died at the vendor recorded success and the Admin
  page agreed with it.
- **Releases are cut by a workflow, not by hand.** `Create release PR` bumps the version and promotes
  `## Unreleased` to a numbered section; merging the pull request it opens is what publishes. Merging
  builds and pushes one image to `ghcr.io/copilotkit/openbot`, signs a build provenance attestation
  for its digest, tags the commit and creates the GitHub Release with `container-images.json` so a
  deployment can name an exact digest rather than a tag somebody could move. See
  [docs/releasing.md](docs/releasing.md).
- **CI now runs the thing it ships.** Two checks were added. `migrations` refuses a schema change
  with no migration written for it, and a snapshot that has drifted from the schema. `image` builds
  the container, boots it with embedded PostgreSQL, and fails if it does not answer or if a
  supervised service is respawning. A single `verify` check covers every job, so branch protection
  needs one entry. The same checks run again against the release commit when a release is published,
  so they gate the release rather than the proposal for one.
- **Sign in with Google, Microsoft or Okta.** Any one of them turns sign-in on; configure several
  and the sign-in screen offers each, on matching buttons carrying each provider's own mark.
  `INITIAL_ADMIN_EMAILS` says who is an administrator. It is required whenever a provider is
  configured, because nothing else grants the role, and it is now a floor rather than a one-off:
  an address it names is made an administrator at every sign-in, so adding somebody to the list
  works even after they have already signed in.
- **SAML and OpenID Connect, registered while running.** `/admin/identity-providers` takes the
  metadata a company's identity team supplies and registers their own IdP. Somebody then types their
  email address on the sign-in screen and the domain decides which provider they are sent to, so a
  company mid-merger can run two. Registering, changing or removing one is administrator-only, which
  the upstream plugin does not require: it guards those routes with a session, and anybody who could
  reach them could register a provider for a domain and mint themselves colleagues.
- **A People screen.** `/admin/people` lists everybody who has signed in, with the provider they came
  through and when they were last here, and lets an administrator promote, demote, or remove
  somebody. Removing ends the session they are using and stops the next sign-in, keyed on the
  address so signing in again through the provider does not quietly create a new account. Every
  change is on the audit trail. Somebody named in `INITIAL_ADMIN_EMAILS` cannot be demoted or
  removed here, and nobody can do either to themselves.
- **One container that runs the whole thing.** The root `Dockerfile` builds an image carrying the
  app, the API, a Bot computer, and optionally PostgreSQL, supervised together. Point `DATABASE_URL`
  at a database you already run and the built-in one never starts; leave it unset and the container
  is self-contained. See [docs/deployment.md](docs/deployment.md) for the measured minimum sizes and
  the platforms it has been run on.
- **Bots can run commands.** `computer_run_command` runs a command in the Bot's `/workspace`, so a
  Bot can install a tool, unpack what it downloaded, or run what it was asked to run instead of only
  driving a browser. Governed like every other action: the policy decides, the audit row is written
  first, and a rule can refuse a shell outright with `intent == "run_command"` or refuse particular
  commands. The command is recorded; its output is not.
- **The audit trail shows the command.** A command row names what ran, the way a file row names the
  path, rather than reporting an element it was never about.
- **`COMPUTER_SANDBOX=on`** turns on Chromium's own sandbox where the host permits user namespaces.
  Which way it went is printed at start-up either way.
- **New chat.** The direct Bot chat has a button that starts a fresh conversation, which it had no way
  to do before: the thread was minted once and remembered for that Bot forever, so the only way out
  of a conversation was to clear the browser's storage by hand.
- **You can watch what a Bot is doing, not only what it is looking at.** The screen answered half the
  question: a Bot spending two minutes in a terminal showed a blank browser and one grey line per
  command, with the output nowhere. A command line in the transcript now opens to show what it
  printed, its exit code, and whether it was cut short or stopped. Beside the screen there is an
  Activity tab carrying every command, file read, file write and listing as they happen, newest
  first, with a count on the tab so a Bot working away from the browser is visible without switching
  to it. A saved file shows its path and size, never its contents. This is a live view of the open
  conversation; the record is still the audit trail.
- **Sign-in is on the audit trail.** Rows for signing in, for being refused, and for the configured
  administrator list granting somebody the role. Two questions had no answer before: who granted
  themselves administrator by editing `INITIAL_ADMIN_EMAILS`, and whether somebody just removed had
  ever been here, since removing them deletes the sessions that were the only evidence. A trail that
  is unavailable never blocks a sign-in.

### Fixed
- **A ref could resolve against a page from a computer that no longer existed.** The generation a
  computer stamps on a snapshot is unique only within one run of it, so a replaced container counts
  from one again and a ref the model is still holding matches a row nothing has overwritten. The
  policy then decides on an element from a dead page, and the audit row names it. Wiping a computer
  cleared the row for that reason and was the only thing that did; replacing one whose image changed
  did not, and the server was never told. A snapshot now carries which run of the computer took it,
  refs from an earlier run resolve to nothing, and the first snapshot of a new run replaces the old
  row however low its generation.
- **A migration stamped in the future silently swallowed the next one.** Drizzle runs a migration only
  when its journal timestamp is later than the newest one the database has recorded, so a migration
  stamped ahead of real time raises that ceiling and every migration written after it is skipped
  until the clock catches up. `drizzle-kit migrate` reports success the whole time. One migration was
  hand-written a day into the future and did exactly that to the next one to arrive: the table was
  never created, and the only sign was an integration test failing on a relation that did not exist.
  The timestamps are corrected, an older inversion between two earlier migrations is corrected with
  them, and the journal is now checked by a test, because nothing else in the build would notice.
  **If you ran a build between these, your database has the wrong ceiling recorded and will skip the
  next migration.** Repair it with
  `update drizzle.__drizzle_migrations set created_at = 1787359000000 where created_at = 1787444747113;`
  or start from a fresh database, where migrations all run in one pass and ordering cannot bite.
- **Every Bot ran a model two generations old, and it was costing tool calls.** The example package
  shipped `gpt-4.1` as the default for every built-in Bot. Asked to open a page behind a sign-in,
  those Bots answered "would you like me to prompt you to sign in?" and called nothing, three times
  out of three, while the prompt forbids that sentence in as many words. On `gpt-5.6-terra` the same
  question produces the tool call first try, so the package now runs `gpt-5.6-terra`. It is a
  default, not a commitment: `model.yaml` still decides.

  The Bots that answer over AG-UI stay on `gpt-5.5`, each for its own measured reason. The framework
  Bot answers nothing at all on `gpt-5.6-*` through the Responses API — `RUN_STARTED`, then
  `RUN_FINISHED`, no text — and the hand-written one cannot use function tools on
  `/v1/chat/completions` with a 5.6 model unless reasoning is turned off, which is the wrong trade
  for a Bot whose job includes deciding when to ask a person for help. It refuses to start on such a
  model now rather than failing one silent tool call at a time. Where a 5.6 model is set deliberately,
  the Responses API is switched on for it automatically, because a deployment that set the model and
  did not know about that switch got a Bot which started, looked healthy, and failed on its first
  tool call.
- **A Bot browsed to a vendor this deployment already connects to.** A Bot holding no grants was told
  nothing about connectors at all, so it treated a connected vendor as an ordinary website: asked
  about Google Drive it opened `drive.google.com`, met a sign-in page, and asked the person to sign
  in to an account the deployment had already connected. Every Bot is now told which vendors exist
  here, held or not, and says plainly which one it has not been granted rather than reaching for the
  browser.
- **A conversation was destroyed by a declined take-the-wheel.** A Bot that asks for help with a
  sign-in and never gets it left a tool call nothing ever answered, and every later turn in that
  thread failed at the provider. This was fixed once for the framework Bot and not for the Bot in the
  box, which is the one behind the Browser Bot, so it went on happening where most people would meet
  it. Both now answer their own unanswered calls with the truth rather than a fake success.
- **A Bot refused because a person had the wheel was told its refs were stale.** The computer flags a
  takeover, the surface branches on that flag, and the flag did not survive the server, so a Bot was
  sent back round the same action against the person who had just taken the browser. Reported and
  fixed by @beardthelion.
- **A person could not take the wheel unless the Bot offered it.** The button appeared only after a
  Bot called for help, so the control a person needs depended on the Bot getting one instruction
  right, and when it did not there was nothing to press. It is there whenever the Bot is driving now.
  The Bot asking for help is still its own row, with its reason.
- **The first message of a new channel could be lost.** A new channel's thread does not exist until
  its first run, so the join that restores history had nothing to settle against; the message was sent
  anyway after a deadline, while that join was still in flight, and the join finishing replaced it
  with the thread's messages, which were none. The deadline now ends the join and waits for it, so
  nothing is left in flight to overwrite anything. The transcript also says it is loading rather than
  showing an empty conversation, and the thinking line is visible for the first time: a CSS rule
  blanked the colour a gradient was built from, so the glyphs were painted with nothing. Reported and
  fixed by @zopeVaibhav.
- **The in-memory snapshot store disagreed with the table.** The database only ever moves a snapshot
  forward; the in-memory one, which is what a test reaches for when it has no database, took whatever
  arrived last. A test could therefore prove a boundary property that is false in a deployment.
  Reported by @beardthelion, fixed by @NathanTarbert.
- **A computer that had opened nothing still reserved a browser-sized frame.** That put a placeholder
  the height of a browser window into the middle of a conversation, above an answer that never
  involved the browser.
- **A Bot named after a deployment route was served without its guard.** The computer router steps
  aside for `/policy` and `/fleet`, which are its own paths and not about a Bot, because Hono matches
  `/*` against zero segments and a single-segment path arrives as a Bot id. It stepped aside on the
  name alone, so it covered everything under those names too: `/policy/status` is `/:botId/status`
  with a Bot called `policy`, and for that whole subtree the access check was never called at all.
  The guard now steps aside only for the deployment path itself, and a Bot may no longer be named
  after one: a package declaring it is refused, and a deployment that already holds such a Bot
  refuses to start and names it rather than serving it. Reported and fixed by @beardthelion.
- **Upgrading never reached a Bot's computer.** A computer is a container the supervisor makes, and it
  was reused by name whatever image it was built from, so once a Bot had one, rebuilding the image
  moved the tag and the container went on running the old one indefinitely with nothing to say so.
  `docker compose down` does not touch these either, because compose did not make them, so even a
  full teardown left them behind. That is worse than stale code: the computer is the browser, the
  workspace and the confinement around both, so a fix to any of them silently did not apply. A
  computer built from a different image is now replaced on next use. Its profile and its workspace
  are volumes and are kept, so a Bot comes back on the new image still signed in to what it was
  signed in to, with its files where it left them.
- **The audit trail could be erased with one statement.** It is append-only because a database
  trigger refuses updates and deletes, and that trigger is row-level, so `TRUNCATE` never reached it:
  anything holding `DATABASE_URL` could empty the table and nothing raised. That is the case the
  guarantee exists for, since it is enforced in the database precisely because the application is not
  the only thing that reaches the table. A statement-level trigger now refuses a truncate, and it
  answers before the retention setting is read, so declaring a retention window no longer permits one
  either. Retention itself is unchanged: rows older than the window are still removed, and recent
  ones are still refused. The connection the application uses is the database owner in the shipped
  compose file, and an owner can still disable or drop a trigger; closing that needs a role with
  `INSERT` and `SELECT` only, which is a separate change. Reported by @beardthelion, who also named
  the failure mode of the obvious fix and saved it from shipping as one.
- **A declined take-the-wheel destroyed the conversation.** A Bot that asks for help with a sign-in
  and never gets it left an assistant message holding a tool call that nothing ever answered, and
  every later turn in that thread failed at the provider. Declining once meant nothing you typed
  afterwards got an answer, with no way back but a new chat. Unanswered calls are now answered when
  the history is rebuilt, with the truth rather than a fake success: no result came, the run has
  ended, carry on without it and say what could not be done.
- **The audit trail could not say why a conversation went where it did.** It recorded the router's
  choice and recorded nothing at all when a person named a coworker with `@`, which is
  indistinguishable from a row that failed to write. A mention is now recorded too, as the person's
  own choice, without asking the model a question they had already answered. The audit page names the
  coworker and separates the three cases: chosen by the person, matched by the router, or the default
  because nothing matched.
- **A Bot with half a connector sent people to a sign-in box.** Granted a vendor's search but not its
  read, it found the document, could not read it, and opened the vendor's website to try, where it
  met a sign-in wall and asked the person to take the wheel. They already had access; the missing
  thing was the Bot's grant, and nothing said so. A gap in what a Bot holds is now reported as a gap:
  it names the capability it would need and says an administrator can grant it on that connector.
- **Answers arrived with no sign of where they came from.** Asked a compliance question, a Bot
  replied with a filing obligation, a dollar threshold, a deadline and a retention period, and the
  audit trail for that turn held one row: the routing decision. A confident unsourced answer is
  indistinguishable from a confident wrong one. Every Bot is now told to cite what it read and to say
  plainly when an answer is from its own knowledge instead. It is told this by the deployment rather
  than per agent, so it cannot be missing from the next Bot somebody adds, and it is explicitly not
  an instruction to go hunting for a source.
- **A Bot browsed to a vendor it already had tools for.** Granted Google Drive, asked what was in a
  document, it opened `drive.google.com` in its own browser, met a sign-in page that browser can
  never satisfy, and asked the person to sign in to an account they had already connected. A tool
  array says a tool exists; it does not say the tool is the way to reach that system, and it was
  competing with a page of prose about the browser that mentions connectors nowhere. A Bot is now
  told which systems it holds tools for, generated from its grants and placed before that prose, so
  enabling a connector changes what the Bot is told on its next run.
- **A question went to a coworker that had no way to answer it.** Routing read the sentence somebody
  wrote about what a coworker is for, which is not the same as what it can reach, so a question about
  a Drive document went to the one whose description says "company knowledge" and which held no Drive
  grants. Candidates now carry the systems they hold tools for. Purpose still decides first: a
  specialist with no connectors is still right for a question about its specialism.
- **A deny rule about submitting a form was walked around by typing.** `computer_type` takes a
  `submit` flag that presses Enter once the text is in, and the policy never saw a key, so a rule
  refused at the button and at the keypress let the third route through. Both shipped copies of that
  rule name both tools now, the key reaches the policy, and the audit row carries it — without it a
  row said a field was filled in rather than that a form was sent.
- **A Bot refused at the door left no trace.** A callback that could not prove which Bot it was
  returned 401 and wrote nothing, so a Bot holding a token the deployment no longer accepted had
  every call refused, returned nothing to its own model, and the model told the person there were no
  results. A false negative delivered as an answer, with the audit trail agreeing nothing had
  happened. Recorded now as `mcp.callback_refused`, naming the tool and the reason but no Bot or
  actor, since both arrive in the credential that just failed to verify.
- **An unanswered request for the wheel followed a Bot around.** Control belongs to a Bot's computer
  rather than to a conversation, so a request nobody took sat there indefinitely and every later
  conversation with that Bot showed a live prompt for work it was not doing, captioned with a reason
  written for somebody else. An unanswered ask now stops being shown after ten minutes and its reason
  goes with it. A person actually holding the wheel is never timed out.
- **`/admin/computers` listed nothing, ever.** Admin addressed the fleet through a per-Bot route with
  a placeholder id, which stopped working when that route began checking whether the caller may act
  as the Bot in the path. The screen renders nothing while the list is null, so a deployment with two
  running computers looked like one with none. The fleet has a route of its own, still
  administrator-only.
- **Every shipped component was recorded twice on a first start.** Two browsers announcing at once is
  ordinary and the insert was already safe for it; the answer was not, so the loser of that race
  named every component anyway and the caller wrote an audit row per name.
- **A Bot could reach the deployment's own network by writing the address a different way.** The
  guard refused `169.254.169.254` and the private ranges as usually written, but not the same
  addresses spelled as an IPv6-mapped or NAT64 form, an integer, or with a trailing dot, so a Bot
  talked into fetching one still reached cloud metadata or an internal host. The address is
  canonicalised before it is checked now, the mapped form of `0.0.0.0` (which reaches every local
  port) is refused, and the container credential endpoints a hosted deployment must never expose —
  ECS and Fargate's `169.254.170.2`, Alibaba's `100.100.100.200` — are refused even when the
  private-host opt-in is on. The same guard backs agent registration, so it is closed there too.
- **The supervisor could adopt a container it did not create.** When starting a Bot's computer hit a
  name already taken, it started whatever held the name and handed it the deployment's computer
  token, so on a Docker host shared with anything else it could drive a stranger's container as a
  Bot's. It now refuses a container that does not carry its own namespace label, read from the
  container rather than inferred, so a second deployment on the same host is never adopted.
- **Removing somebody left the credentials they had granted this deployment sitting in the vault.**
  Removing them from the People screen ended their sessions and stopped the next sign-in, and left the
  refresh token behind, unrevoked. They could not use it — the account comes from a session they no
  longer get — but "we removed their access" was not true of the token, which for a connector read as
  the person asking is the part that matters. Removing somebody now retires it, and each retirement is
  on the audit trail as `mcp.account_disconnected`. Deleting a person's row used to be worse, because
  it took the connection record with it and left the credential reachable by nothing at all; those are
  found and retired too. This stops the deployment holding a usable secret. It does **not** withdraw
  the grant at the vendor, which needs revoking there until disconnect ships, and the audit row says
  which of the two happened rather than implying both.
- **The one-container image registered a coworker it could not run.** `MANAGED_AGENT_AG_UI_URL`
  defaulted to `localhost:4201` and was required, so Risk Analyst appeared on the roster and every
  conversation with it failed. The URL is optional; the package omits that coworker when it is
  unset. `scripts/start.sh` still points it at `agent-langgraph` on a laptop.
- **A boundary rule applied on one server out of N.** The policy is read from memory on every action,
  which is right, but memory was only ever filled at boot. An administrator's new deny rule was
  enforced by whichever process served the request and roughly one action in N went through it, while
  the admin screen reported success because the row really was saved and the audit trail agreed
  because it records the boundary each process started with. Both honest, and both describing
  something other than what the fleet was enforcing. A write now announces on Postgres in the same
  transaction and every server re-reads, including on reconnect, so a server that was down when the
  rule changed catches up rather than waiting for a restart. Reset travels the same way.
- **A ref resolved on one replica and nowhere else.** The gateway turns the opaque ref in a click into
  the element it points at, and that mapping lived in a `Map` in the process that took the snapshot.
  On any other replica the ref resolved to nothing, so a deny rule written about the element did not
  match and the click went through, recorded as allowed with no rule. It is in Postgres now, keyed on
  the generation the computer stamped, so a ref from a superseded page still resolves to nothing.
- **Anybody signed in could act as anybody's Bot.** The Bot id travels in the path and the acting
  routes checked only that somebody was signed in, so a signed-in person could drive another person's
  private Bot, reset its browser, read its screen and fire its granted tools. Every route under a Bot
  id now asks the store the same question the roster already asks, and a Bot that does not exist and
  one belonging to somebody else answer identically.
- **The computer fleet listing was open to any signed-in person.** It ignores its `:botId` and returns
  every Bot's machine, so it told anybody who could reach it every Bot id in the deployment and
  whether each was running, private coworkers included. Administrator-only now.
- **A Bot id could name a directory outside the profiles volume.** The id arrives as a URL segment or
  a header, was joined onto a filesystem path, and `reset` deletes that path recursively as root, so
  `../../tmp/something` deleted it. Refused at the request boundary and again where the path is built.
- **A mistyped deny rule permitted instead of refusing.** A rule that parsed and evaluated but
  answered with something other than true or false was neither a match nor an error, so
  `deny: ["Submit order"]` — what somebody writes who reads the list as labels — let the action
  through with nothing logged, while the rule sat on the Boundaries page looking as though it were in
  force. Any non-boolean answer is now a broken rule and takes the existing fail-closed path.
- **Rotating a Bot's key left the old one live.** Editing a key wrote a new vault row and repointed
  the Bot at it, leaving the previous credential decryptable and still valid with nothing listing it,
  so rotation did not do the one thing rotation is for. Deleting a Bot left its key live too. Both
  revoke now.
- **Nothing recorded what changed about a Bot.** Ten mutating routes wrote one audit row between them
  and there was no event type for any of the other nine. A Bot's endpoint is where conversation
  content is sent, so "who pointed this Bot at that host, and when" is the first question in an
  incident and could not be answered. Eight event types and eight rows now, recording what changed and
  never a value.
- **The people list and the channel list grew without bound.** Both were read in full on every render,
  and reading one person ran the whole people aggregate over the deployment twice per role change.
  Both are paged now, and the people screen searches on the server so somebody can be found without
  walking pages.
- **A computer accumulated one browser per Bot, forever.** `COMPUTER_MAX_BROWSERS` and
  `COMPUTER_BROWSER_IDLE_MS` set the two limits. Nothing closed an idle one, so a deployment
  where every employee has a Bot trends toward a resident Chromium per employee in one container until
  it is killed for memory. There is a cap and an idle timeout, and closing one costs only a relaunch
  because the profile is on disk.
- **The audit screen's filters were sequential scans.** It filters by event type, by who did it and by
  what it was done to, and the only index was on the timestamp, over what becomes the largest table in
  the deployment. Each filter leads its own index now.
- **A deployment with no identity provider came up open by default.** Covered under Changed above,
  and listed here too because it is the one on this list that was reachable from the internet.
- **Registering a company's identity provider was owned by whoever registered it.** Better Auth
  answers its own listing route with only the providers the person asking registered, and refuses a
  removal from anybody else, so a second administrator opened the Identity providers screen, found
  it empty, and registered one that already existed. Worse, the row cascaded from that person's user
  row: deleting the administrator who set sign-in up deleted the company's sign-in with them. What is
  registered is a fact about the deployment, so reads and removals go through OpenBot's own
  administrator-only routes against the whole table, and a provider outlives the person who added it.
- **A customer's client secret was in the clear.** The SSO plugin writes `oidc_config` and
  `saml_config` as plaintext JSON, with the OAuth client secret for that company's directory inside
  them: the one secret here not going through `KEY_ENCRYPTION_KEY`. Both are now encrypted at rest.
  Rows written before this still read, and are re-encrypted the next time they are written. OAuth
  access and refresh tokens use Better Auth's own encryption, keyed on `BETTER_AUTH_SECRET`.
- **A failed provider registration looked like a button that did not work.** The error was rendered
  on the page behind the dialog, which was covering it.
- **Deleting a component in the playground could release one the build ships.** `DELETE
  /api/sandboxed/:name` deleted from the shared components table by name, without checking
  which kind of component the name belonged to. Naming a compiled component removed its
  governance row, and the foreign keys took that component's per-Bot withholdings and its
  function grants with it. Withholding is the half that fails open: a published component is
  available to every Bot unless a row says otherwise, so the next catalogue announcement brought
  the component back published, and available to a Bot it had deliberately been kept from. The
  audit row called it `kind: "sandboxed"`. The endpoint now refuses a name this surface does not
  own and answers 404, the way publishing already did. A governance row whose source is already
  gone is still this surface's to clear.
- **A write could follow a symlink out of the Bot's workspace.** The confinement resolved the
  directory a write would land in but not the name it would land on, so a link left at `notes.txt`
  pointing outside was followed by the write; a read through the identical link was already refused.
  The gateway had already decided and written the audit row against the path as it was asked for, so a
  rule written for `credentials/` never saw the file that was written and the trail named a file
  nothing had touched. A dangling link escaped the same way, because resolving the path throws where
  the write would still land. Links pointing back inside the workspace continue to work.
- **A Bot could become root inside its container.** `sudo` was granted as `NOPASSWD: ALL`, and the
  comment above it named the two conditions that made that acceptable: the container being one Bot's
  alone, and not holding a database. The image meets neither, because the supervisor is deliberately
  not in it and `EMBEDDED_POSTGRES=on` is a documented way to run it. So root read another Bot's
  workspace, the API's environment, and the audit database recording what it did. The grant now names
  the package managers, so `apt-get install` still works and `sudo cat /proc/1/environ` does not. It
  is a floor rather than a boundary: code a model wrote needs a computer per Bot with
  `COMPUTER_SUPERVISOR_URL` and a sandbox under it with `COMPUTER_RUNTIME=runsc`, both of which this
  already supports and neither of which the single-container image can reach.
- **A command could take the computer down, or outlive being stopped.** Output was accumulated in
  full and only trimmed at the end, so `cat` of a large file allocated until the process that owns
  the browser died; it is now bounded as it arrives, and still reports that it was truncated rather
  than quietly ending. A stop signalled bash alone, so `sleep 30 | cat` left its children holding the
  pipes and the call never returned; the whole process group is signalled now. A `timeoutMs` of zero
  or less killed the command before it started and called it a timeout; it has a floor as well as a
  ceiling.
- **Stop did not reach a running command.** The `/exec` route never took the person's abort, so the
  plumbing for it was dead code and a stopped run left the command finishing inside the container.
- **The live-screen socket did not check the address it was given.** Every acting path resolved
  through the gateway, which refuses a foreign or cloud-metadata address; this one asked the provider
  directly and then put `COMPUTER_TOKEN` in the query string of whatever it was told.
- **`COMPUTER_SHELL_ENV` refuses the names that run before a command.** Naming `GITHUB_TOKEN` is an
  operator deciding a Bot may use a token. Naming `BASH_ENV`, `ENV`, `LD_PRELOAD` or the shell option
  variables is handing a Bot a hook into every later command, which is unlikely to be what was meant,
  so those are refused and said out loud rather than passed. A name that is not a variable name is
  now reported too, instead of quietly disappearing.
- **A deny rule naming one field refused every action that did not have it.** `deny:
  contains(command, "rm -rf")`, the example the documentation gives, refused every click, keypress,
  navigation and file read in the deployment. Two correct behaviours combined into a wrong one: the
  policy context left out fields an action did not have, cel-js treats a missing field as an unknown
  identifier and throws, and a thrown deny counts as a match so that a mistyped deny refuses rather
  than quietly permitting. Every field is now bound, with a neutral value where the action has
  nothing to put there, so a rule about a shell answers honestly about a click instead of refusing
  it. Rules about the action they are for are unchanged. The audit row still omits what did not
  happen.
- **A command longer than 45 seconds reported failure while it carried on running.** The transport
  gave every call the same deadline, which was shorter than the shell's own 120 second default and
  600 second maximum, so `apt-get install` told the person the computer had not responded and then
  finished installing inside the container. A command now gets a deadline that outlasts the shell,
  which reports a timeout itself and says so.

- **A Bot's shell no longer inherits the deployment's environment.** Commands ran with the computer
  process's own environment, so `env` in the one-container image printed `KEY_ENCRYPTION_KEY` and
  the rest of `.env`. The shell now receives PATH, locale and terminal names, and the proxy
  variables. Userinfo is stripped from a proxy URL, so a password in `HTTP_PROXY` is not in `env`.
  Anything else is named in `COMPUTER_SHELL_ENV`.
- **A deployment served over plain HTTP could not start a conversation.** The chat surface minted
  identifiers with `crypto.randomUUID`, which browsers withhold outside a secure context. On a
  laptop `http://localhost` counts as one, so this never showed up in development; on a real
  address it does not, and the surface did nothing at all when you pressed send. No message, no
  error. Ids now come from an API with no such restriction.
- **A Bot asked to be signed in, in words, and nothing happened.** Handing over the browser is a tool
  call, and a sentence in the transcript is not one: "please sign in and let me know" leaves the
  person with no wheel to take and the page where it was. Bots wrote that sentence anyway, and one
  went further and asked for a username and password to be typed into a sign-in page nobody could
  reach. The guidance now says that calling `computer_request_help` is what asking means, names the
  sentences that are not it, and says the person cannot see the page at all until control is handed
  over. Asked to file an issue on a site it was not signed in to, a Bot now offers the wheel on the
  first attempt instead of the third.
- **A package Bot did not know it had a computer.** The instructions that make the computer usable —
  snapshot before acting, and ask a person to take the wheel at a sign-in rather than reporting the
  task as impossible — were imported by the two shipped Bots and by nothing else, so a built-in agent
  knew only the role its package gave it. The tools were on offer to it the whole time. Asked to file
  an issue on a site it was not signed in to, it browsed to the page, said it could not, and never
  called `computer_request_help`, so nobody was ever offered the wheel. Built-in agents are now told
  the same thing the shipped Bots are told, wherever a computer is configured.
- **A chat could quietly forget everything and carry on.** The browser remembers a thread id for each
  Bot, and nothing ever asked whether Intelligence still had that thread. Where it did not, the
  transcript loaded empty, every later message silently recreated an empty thread under the same id,
  and the Bot answered as though the conversation were new — with the reason nowhere but the server
  log, as a 404 flattened into a 500 by the time it reached the browser. A remembered thread is now
  checked before it is used: one the platform provably does not have is replaced, because there is no
  conversation left to lose, and a check that fails for any other reason keeps the thread and says on
  screen that earlier messages could not be loaded. A person reading a confident answer can now tell
  whether the Bot has read what came before it.
- **The first browser action a Bot was ever asked for failed.** Creating a computer and starting it
  are two calls to Docker, and a name the daemon has not published yet answers the second with a 404.
  The supervisor treats that as a lost race and rebuilds, which is right, but it went straight back
  round: the retry landed a millisecond later, saw the same unpublished name, and spent the only
  other attempt on it. The whole request then failed as Docker being unreachable, the person was told
  the computer could not be started, and the next message worked. It waits one poll interval before
  rebuilding now, which is what the health wait already uses for the same question.
- **A framework Bot asked for a browser action and nothing happened.** `agent-langgraph` ends a run
  when the model calls a tool the surface owns, which is how a tool that lives in the browser is
  supposed to work: the run finishes, the surface acts, and the next run carries the result. But the
  call was only reported to the surface from the node that executes this deployment's own tools, and
  that node is exactly what an ending run skips. The person saw their own message, no answer under
  it, and no explanation, because a run that finishes carrying nothing is not an error. Every Bot
  action in the browser was affected: opening a page, filling a form, asking for help at a sign-in.

### Changed

- **A retention policy for the audit trail.** `AUDIT_RETENTION_DAYS` removes rows older than the
  window it names, swept hourly by whichever server holds an advisory lock. Unset by default, because
  deleting somebody's audit trail because a default said so is the worse of the two failures. The
  trail stays append-only: the database permits a delete only when the transaction declares a
  retention window and only for rows already outside it, so removing recent rows is still impossible
  and an `UPDATE` still is under every condition.
- **`allowed_groups` is documented as a declaration, not a control.** The tenant package writes it and
  nothing reads it on any access path, and `users.groups` is written by nothing either, so both halves
  of the rule are waiting on group membership arriving from the identity provider. Channel access is
  membership alone. The columns stay, because they are the right shape for the rule they are named
  for. Thanks to [@NathanTarbert](https://github.com/CopilotKit/OpenBot/pull/92) and
  [@andreolf](https://github.com/CopilotKit/OpenBot/issues/82).
- **Running with no sign-in takes a flag and nothing else.** It used to be locked with
  `NODE_ENV=production`, which is exactly backwards: `NODE_ENV` is unset unless somebody sets it, so
  a container on a VM with a hand-written env file and no identity provider served every visitor on
  the internet as an administrator, silently, because nothing looked wrong from the outside. A
  deployment with no provider now refuses to start unless `OPENBOT_SINGLE_USER=true` says it was
  meant. `.env.example` ships that line switched on, so a clone still runs with no configuration at
  all, and the line is greppable in a way a default never was. `OPENBOT_DEV_NO_AUTH` is still
  honoured.
- **Requires Better Auth 1.7**, which adds an `issuer` to every account. Migrations `0002` and `0003`
  add the column and backfill existing rows with their provider's real issuer, so nobody is asked to
  sign in again. The column stays nullable on purpose: a rolling deploy runs migrations and then
  serves from old and new replicas at once, and an old replica writes an account without it, so
  making it required in the same release would break the first sign-in of everybody who landed on a
  replica that had not been replaced yet. The constraint belongs to a later release.
- **Where a Bot's computer runs is now a plug.** One `ComputerProvider` interface sits under the
  gateway, with the Docker supervisor as one implementation and a shared computer as another. A
  computer somewhere else is an adapter rather than a change to the governed path. Thanks to
  [@mu-hashmi](https://github.com/CopilotKit/OpenBot/pull/57) for the refactor.
- The address a provider hands back is checked before anything is sent to it, and the cloud metadata
  addresses are refused whatever a provider says.
- The container image runs as an unprivileged user rather than root.

## 0.0.1

First tag.
