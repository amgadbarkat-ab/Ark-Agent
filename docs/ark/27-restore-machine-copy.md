# Bringing back the copy a repair kept (Windows, for support)

Written 24 December 2026, for v0.1.80. **Not tried on Windows yet.** It is written from how ArkAgent,
Podman and WSL work, not from having done it. Try it on a spare computer before doing it with a
customer, and correct this page.

## When this is needed

The set-up found an engine machine that Podman does not know, and the person chose Repair. ArkAgent
kept a copy, cleared the machine and made a new, empty one. If the person had worked with ArkAgent
before, their chats and digital employees are in the copy.

- **The copy:** `ArkAgent-copies\podman-openbot-<number>.tar`, beside the `ArkAgent` folder in the
  person's own Windows folder. The highest number is the newest.
- **It is not protected.** It may hold chats, files and sign-ins. It stays on the customer's computer:
  do not ask for it by email, and do not upload it.
- **If the person has not chosen Repair yet,** stop there: nothing has been copied or deleted. The
  machine is still in WSL as `podman-openbot`. Make the copy by hand first (step 2), then go on.

## What must be there

1. **The same Windows account,** and the **same `ArkAgent` folder** as before. The key that opens the
   saved sign-ins is in that folder, encrypted for that Windows account. Without it the chats can come
   back, but every saved sign-in and AI key has to be entered again, and ArkAgent may refuse to start
   on the old database.
2. **Free disk space** for the copy twice over.
3. The copy itself. Work on it as it is; never delete it until the person has seen their work again.

## Steps

In PowerShell, in the person's own account. Nothing here acts on other WSL distributions. Do not use
`wsl --shutdown`, `podman machine reset`, or anything on `podman-net-usermode`.

1. In ArkAgent choose **Stop ArkAgent**, then quit it.

2. Only if there is no copy yet:

   ```powershell
   mkdir "$HOME\ArkAgent-copies" -Force
   wsl --terminate podman-openbot
   wsl --export podman-openbot "$HOME\ArkAgent-copies\podman-openbot-1.tar"
   ```

3. Open the copy beside the new machine, under **another name**, so that neither touches the other:

   ```powershell
   wsl --import arkagent-restore "$HOME\ArkAgent-restore" "<the copy>"
   wsl -d arkagent-restore -u user podman volume ls
   ```

   Look for the names that end in `_postgres-data` (chats, digital employees, settings),
   `_agent-workspace` and `_agent-profiles` (the employees' files and browser profiles). If there is
   none, the copy holds no work and there is nothing to bring back: go to step 7.

4. Take them out. For each of the three names:

   ```powershell
   wsl -d arkagent-restore -u user podman volume export <name> -o /tmp/<name>.tar
   wsl -d arkagent-restore -u user cp /tmp/<name>.tar /mnt/c/Users/<account>/ArkAgent-restore/
   ```

   If `podman` does not run in there, the same files are under
   `/home/user/.local/share/containers/storage/volumes/<name>/_data`.

5. Keep what the new machine has now, in case anything was done in it since. ArkAgent is still stopped.
   Start only the machine, and export the same three names from it to other files:

   ```powershell
   podman machine start openbot
   wsl -d podman-openbot -u user podman volume export <name> -o /mnt/c/Users/<account>/ArkAgent-restore/new-<name>.tar
   ```

6. Put the old ones in the place of the new. A volume has to be empty first, or old and new files mix
   and the database does not open. For each name:

   ```powershell
   wsl -d podman-openbot -u user podman ps --all --filter volume=<name>
   wsl -d podman-openbot -u user podman rm <each container it lists>
   wsl -d podman-openbot -u user podman volume rm <name>
   wsl -d podman-openbot -u user podman volume create --label com.docker.compose.project=<project> --label com.docker.compose.volume=<volume> <name>
   wsl -d podman-openbot -u user podman volume import <name> /mnt/c/Users/<account>/ArkAgent-restore/<name>.tar
   ```

   `<project>` is the part of the name before the first `_`, and `<volume>` the part after it. ArkAgent
   makes the containers again when it starts. Then open ArkAgent and start it, and let the person look
   at their chats and digital employees.

7. When the person says that their work is there: remove what this made, and only that.

   ```powershell
   wsl --unregister arkagent-restore
   Remove-Item "$HOME\ArkAgent-restore" -Recurse
   ```

   The copy goes with **Delete this copy** in ArkAgent's set-up window, or by hand.

## If it does not work

Put the new machine's own volumes back from the `new-` files in the same way (step 6). The copy is
unchanged, so nothing is lost by stopping.

## Still to find out on a real Windows computer

- Whether `podman` runs inside an imported copy without the machine being started by Podman.
- Whether the user inside is `user` in every version we have shipped.
- Whether the volume names and labels are as above on a customer's installation.
- How long the export and import take for a machine of 20 GB.
