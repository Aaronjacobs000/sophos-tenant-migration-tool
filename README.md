# Sophos Fusion Tenant Migration Tool (formerly Sophos Central)

> **Unofficial project, not from Sophos.** This is a personal project by an individual. It is
> not an official Sophos product and it is not built, endorsed, supported, or warranted by
> Sophos. It calls the public Sophos APIs using credentials you supply. Use it at your own
> risk, and raise problems as issues on this repository rather than with Sophos support.

A locally run web tool for moving configuration and devices between two Sophos Fusion (formerly Sophos Central) tenants.

It connects to a source and a destination tenant through the public Sophos Fusion APIs, shows policies, groups, exclusions, web filtering, AI Defense policies and devices side by side, and moves the items you pick, including policy assignments. Policy clones, exclusion, web filtering and AI Defense copies and device migrations can be previewed with a dry run first, and every write is recorded in an audit log. Device moves use the two-tenant migration flow and show each device's progress live.

![Dashboard showing the source to destination route, the four migration steps and the preload counts](docs/screenshot.png)

## Features

### Connecting

There are two ways to connect:

- Direct tenant mode: a Client ID and Client Secret for each tenant, created under *Global Settings > API Credentials*.
- Partner or organization mode: one partner or organization credential that manages both tenants. The tool loads the tenant list and you pick the source and destination. The Partner Explorer page lists every managed tenant and searches for devices across all of them.

A first-run wizard walks through either mode, tests the connection before saving, and stores the result in a local `.env` file.

### Policies

Endpoint policies are grouped by product, source on the left and destination on the right. A deep match reads the full settings of every policy that exists on both sides, and each product shows a small bar of how many policies match, differ, or exist on one side only. You can hide products where everything matches.

![Policies page. Application Control has one policy that matches and one that differs by one setting, both ticked as already on the destination, one on the source only with a Clone button, and one on the destination only](docs/policies.png)

Compare opens one table of settings grouped by section, with readable labels (the raw setting key shows when you hover a row). A tick marks a source policy that is already on the destination. Policies pair by type and name, and a name that differs only in case pairs when just one policy matches it. A name that matches more than one is marked *ambiguous name* and is not cloned, because the destination may hold it under another case already. Clone copies a source-only policy to the bottom of the destination's priority order, just above the base policy, and ends with a list of each policy marked created, already there, or failed, with notes on settings changed to fit. Sophos moves the other policies of that type up one place to make room, and down again when the clone is deleted; for some types, such as peripheral control, that also updates their last modified time, though nothing else about them changes. Compare offers to overwrite a destination policy with the source version. Destination policies can be deleted from a row menu after a double confirmation.

A clone also adds each policy's assignments on the destination, after the policy is written:

- Device groups and user groups are matched by name, users by email and then name, and devices by hostname. A device group or device must also be the same type, computer or server.
- A tenant a device has left keeps its old record. A destination record last seen before the device registered on the source is that old record and is passed over. Of several current records, the one seen most recently is taken and the result says so; two seen at the same time are not matched.
- Mirror the groups first. A device that has not moved yet is reported as pending, not failed. Once its move lands, clone the policy again: a policy already on the destination is left as it is and only its assignments are added.
- Assignments are added to what the destination policy already has; none is removed. Each write is read back by ID.
- Anything that matches nothing, or more than one object, is listed with the reason. Export assignments (CSV) lists every source policy's assignments, so you can set those by hand.

Preview, on the Policies page and on Compare, shows what a clone or overwrite would do, including each assignment it would add and each one it can't match.

When a web control policy points at a web filtering profile, the clone maps the profile ID to the destination profile with the same name. If the destination has no such profile, the policy is not cloned and the result names the profile to copy first, because Sophos refuses a web control policy without its profile. The deep match and Compare show the profile by name, so a correct clone matches.

A Linux runtime detection policy points at a detection profile by ID and version. The clone maps it to the destination profile with the same name, at that profile's latest version, because each tenant numbers its own versions. The tool does not copy these profiles: if the destination has no profile of that name, the policy is not cloned and the result names the profile to create there first. The deep match and Compare show the profile by name, and a version that is the profile's latest as "latest".

Sophos accepts at most 1000 applications in each application control list (controlled and allowed) through its API, and every write replaces the whole list, so a longer list can't be sent in parts. A policy over the limit is not cloned or overwritten, and the result gives the count.

### Web filtering

Site lists and web filtering profiles copy to the destination. Copy site lists first: a profile refers to site lists by ID, and the copy maps each one to the destination list with the same name. Profile links to policies are not copied; cloning the web control policy makes the link. A copy ends with a list of what was created, with notes on anything that was mapped or left out. A tick marks a source list or profile that is already on the destination. Destination site lists and profiles can be deleted from a row menu to undo a copy, after a preview and a double confirmation; each delete is audited.

Checks from the Sophos web filtering guide:

- A tenant holds at most 20 site lists, and a list at most 750 sites. A list that would pass either limit is not sent, and the preview says so.
- Preset, category and category group names can differ between tenants. Before a profile is sent, its names are checked against the destination's (`GET /web-filters/v1/profiles/metadata`). A profile with a name the destination doesn't have is not sent, and the result names it. If the destination's names can't be read, the profile is sent and the result says the names were not checked.
- A list or profile with the same name on both sides is compared. When the content matches it is *already there*; when it doesn't, it shows as *differs*, with what differs (sites, description, preset, category actions or site list rules). The results then offer to overwrite them. That asks twice, then replaces each one with the source version by `PUT`, keeping the destination's name. Each overwrite is audited.

### AI Defense

AI Defense policies copy to the destination through the Sophos Fusion AI Defense Policy API (GraphQL, v1), with the same credentials. The page lists both tenants' policies in priority order, with their state, rules, what they apply to and their sensors, and compares each source policy with the destination's. It says when a tenant is not set up for AI Defense: a destination in that state still takes copies, but Sophos enforces them only once AI Defense is licensed and set up there.

- A copy brings the rules, the base rule (the Generative AI and app control category actions), description, tags, the starter template it came from, and the state. Rules name applications, categories, risk levels and compliance from Sophos's AI catalog, which is the same on every tenant.
- The Endpoint sensor's scope names users, user groups, devices and device groups by ID. Each is matched on the destination the way policy assignments are: groups by name, users by email and then name, devices by hostname. A device that has not moved yet is pending; once its move lands, copy the policy again and only what is missing is added. Nothing is taken out of a destination policy's scope.
- Sophos puts a new policy at the top of the order. A copy is created turned off, moved to the bottom (below the destination's own policies and the copies before it in the run), then turned on if the source policy is on. Sophos won't turn on a policy that names nobody, because it would apply to everyone, so a copy whose users, groups and devices are all missing stays off, and the result says so.
- Not copied, with the reason in the results: the Firewall sensor (its scope names firewall groups and the firewalls' own web policies by ID), the DNS Protection and Protected Browser sensors, partner policies, and a base policy where the destination has none, because a base policy can't be turned off or deleted. The source's base policy pairs with the destination's whatever their names. Activity, the app inventory and the AI Defense settings and licence stay with each tenant.
- Policies pair by name, ignoring case. Sophos accepts two policies with the same name, so a name more than one policy has is ambiguous and nothing is sent.
- A policy on both sides is compared on its rules, base rule, description, tags, state and whether the Endpoint sensor is on. The results offer to overwrite one that differs. That asks twice, keeps the destination's name and place in the order, sends the destination's other sensors back as they are (an update replaces the whole sensor list), and turns the policy on or off to match. Sophos ignores an empty tag list, so tags the source doesn't have stay, and the result says so.
- Each copy, overwrite and scope addition is read back by ID, and every write is audited. Destination policies can be deleted from a row menu to undo a copy, after a double confirmation; the base policy and partner policies can't be.
- A tenant that Sophos Fusion does not hold, or that the credential can't reach there, says so on its side of the page.

### Groups

Endpoint groups and user groups mirror to the destination by name and description. Sophos refuses commas, semicolons, # and double quotes in an endpoint group's name and description through its API. The mirror replaces them with spaces in a description and says so in the results; a group with one in its name is not mirrored, and the result says to rename it on the source. A group already on the destination, matched by name in any case, is skipped, and a tick marks it on the source side. A mirror ends with a list of every group marked created, already there, or failed. Members are not copied, because source device IDs mean nothing on the destination. After a device move, the job page can add each moved device to the destination group with the same name as its source group, or to another destination group picked in its row, so policies assigned to that group follow it.

### Exclusions and lists

Eight global lists copy with the same duplicate check: scanning exclusions, allowed items, blocked items, isolation exclusions, intrusion prevention exclusions, custom exploit mitigation applications, Website Management entries, and websites excluded from TLS decryption. A copy ends with a list of every item marked created, already there, or failed. Rows that exist on both sides are dimmed, and a tick marks a source item that is already on the destination. Copy the Website Management entries before cloning web control policies, because those policies refer to their tags.

### Device migration

- Moves devices from source to destination, or back again if something moved by mistake.
- Shows both tenants' devices with OS, health, IP, user and last-seen time. Devices that have not checked in for 14 days are marked stale and cannot be selected, and the server checks the window again before it creates a job.
- A tenant keeps a device's old records after a reinstall or an earlier move, sometimes thousands of them. Of the records with the same hostname and type seen in the last 14 days, each one last seen more than an hour before the newest is tagged *older*, and the selection counts them: the device checks in under its newest record, so moving an older one moves nothing.
- One job takes at most 1000 devices, the Sophos API's limit. The tool refuses a larger selection before it sends anything, so move them in batches of 1000 or fewer. A device listed more than once counts once and is sent once.
- Before you start, the Start migration page reads the Device Migration setting on both tenants and says whether it is on, when it ends, or whether it closes within a day. Both tenants must allow migration, so the tool creates no job, and a dry run does not pass, while either one has it off or expired.
- It also reads both tenants' licences, compares the destination's free seats with the selected computers and servers, and flags products the source has that the destination lacks (endpoint and server protection, XDR, MDR, Device Encryption). Product names map loosely to features, so this warns and never blocks.
- And it reads tamper protection: the global setting on both tenants, and how many selected devices have it on now. You don't need to turn off tamper protection to move devices. A moved device takes the receiving tenant's tamper protection, so the card warns when the receiving tenant has it off for the whole tenant: moved devices would arrive without it. The API can only read that setting, so turn it on in Sophos Fusion under *Global Settings > Tamper Protection*.
- And it checks for known Sophos issues that affect a move, from the [Known Issues list](https://docs.sophos.com/support/kil/index.html). MACEP-11452: a Mac moved through the API to a tenant in another data region only partly migrates, so updates, Live Query and Live Connect fail. When the tenants' regions differ, the card warns with the number of selected Macs: after the move, uninstall Sophos from them and reinstall it from the receiving tenant. It never blocks.
- And it reads the selected devices' agents and protection packages (`GET /endpoint/v1/endpoints?ids=&view=full`) and the destination's licenses. A moved device keeps the protection package the sending tenant assigned, and Sophos counts it against the license for that package, so devices from a tenant with only XDR arrive on XDR in a tenant licensed for MDR. The card warns when the packages differ from the destination's MDR or XDR license; set the package on the job page after the move. It also warns about old agents (a core agent two or more years old, or not updated for a year), which moved in testing but each raised a "Failed to protect computer" alert about an hour later while its health stayed good, and about Windows agent 2023.2, which the [Sophos migration guide](https://developer.sophos.com/endpoint-migrations) says can't move. It never blocks.
- The checks and the pre-flight read the selected devices 100 at a time (`GET /endpoint/v1/endpoints?ids=`), so 1000 devices take 10 calls.
- A dry run shows the calls the real run would make, the groups the selected devices are in, and how many have tamper protection on. Each device's tamper protection is recorded with the job.
- Each job has the name you give it when you start it. The Migrations page shows the name with the route under it, and the job page uses it as its title.
- Sophos reports a device moved within seconds, but the device only arrives when it next checks in to the receiving tenant, under a new ID (2 to 25 minutes in testing). So a job's status follows the devices' check-ins:
  - Requested: Sophos has accepted the job and no device has checked in to the receiving tenant yet.
  - In progress: at least one device has checked in.
  - Completed: every device has checked in.
  - Completed with failures: every device has either checked in or failed, and at least one failed. Failed: none checked in.
  - A device fails only when Sophos reports it failed, or when the job expires (14 days after it was created) before the device checked in. A device that is still waiting, such as a laptop that is switched off, stays waiting and shows how long it has waited.
- Clicking a job opens a monitor: the sending tenant on the left, the receiving tenant on the right, and a row per device showing whether it has moved, with its new ID and check-in time once it arrives (see [How device migration works](#how-device-migration-works) for how exact that time is). A progress ring shows the share of devices that have arrived, and the Migrations page shows a small version of it next to each job.
- Each row also shows the device's tamper protection: at the source on the left, and on the receiving tenant once it has arrived. A device that had it on at the source and arrived with it off is flagged, and the page says how many did.
- Below the rows, after the group membership card, three actions run on devices that have checked in. None runs on its own: each is previewed, then confirmed once, and the results show per device. All work in either direction.
  - *Protection package* shows the package each arrived device is on and sets the one you pick, offered only where the device lists it as available. Computers and servers are sent apart, at most 1000 a request, and each record is read back. "All" and "None" are never sent.
  - *Tamper protection* turns it on where it is off. The move already gives each device a new tamper protection password from the receiving tenant; *Make new passwords* changes it again, for example if you shared it during the move, and is off by default. Tick either or both, and pick *All arrived devices* or *Only those with it on at the source*. The choices are remembered for the job in that browser. After the change, the tool reads each device back and reports it done, requested (Sophos accepted it, but the read-back doesn't show it yet), or failed with Sophos's reason. While tamper protection is off for the whole receiving tenant, a device can't be turned on: the preview shows it as *can't turn on*, nothing asks Sophos to turn it on, and new passwords can still be asked for. Devices without tamper protection, such as Linux, are skipped. No password is shown, logged or kept.
  - *Scan arrived devices* asks each one to run a scan under the receiving tenant's policies. Sophos only says the scan was requested; a scan that runs shows as an event on the device in Sophos Fusion. Many devices scanning at once slows them down, servers especially.
- The monitor refreshes itself and can be left open: it checks every 10 seconds during the handover and every 30 seconds while devices wait to check in, slows to every 5 minutes while the job's credentials are refused, and stops once the job has finished. It shows when it last checked and when it checks next, and reconnects on its own if the tool restarts. *Wall view* hides the menus, scales the page to the screen and pages through the devices when they don't all fit. The Migrations page refreshes every 30 seconds.
- Each job records the tenants it ran against and stores its own credentials, encrypted (see [Security](#security)), so it keeps checking the right tenants after the tool is pointed at another pair. If Sophos later refuses those credentials, for example because they were deleted in Sophos Fusion, the job page and the Migrations page say "credentials rejected", keep showing the last known state with the time of the last successful check, and offer to attach new credentials. A failed check never replaces what the job last saw.
- Jobs started with earlier builds of the tool have no stored credentials. The job page says so and can attach the tool's current connection, or entered tenant credentials, after checking that both tenants know the job.
- Some jobs recorded their tenants by ID only and show "Tenant" and the start of the ID. The tool fills in the name when it can match the tenant ID to the tool's current connection (its label, or the partner's tenant list) or to another job. That happens when credentials are attached, when the job is next checked, and when the Migrations page loads. A recorded name is never changed.
- The Migrations page merges jobs from both tenants' APIs with the ones started here, so moves started in the Sophos Fusion console or from another workstation show too. A job both tenants list shows once, from the sending tenant when it has the job, because the sending tenant knows a job only once its move has started.
- Jobs are kept in `data/migration-jobs.json`, so a job page still opens after a browser refresh or a server restart.
- A started migration can't be cancelled. The Sophos migrations API has no cancel or delete (DELETE answered 404 on 25/09/2026), so the tool has no Cancel button. A receiving job that the sending tenant never picks up stays listed until it expires, 14 days after it was created. That includes a move whose trigger the sending tenant refuses, or whose receiving job comes back without a handshake token: the error says the move did not start and when its receiving job expires. When the trigger gets no clear answer, the receiving job is left in case the move started, and the error says when it expires.

The Migrations page, a job's monitor, and the same monitor in wall view:

![Migrations page listing seven jobs with their status, a progress ring for each, and one job whose credentials were rejected](docs/migrations.png)

![Monitor for a job of seven devices: three arrived with their new IDs, three waiting for check-in, one not handed over yet, and a ring at 42 percent](docs/job-monitor.png)

![Wall view of a 36-device job without the menus, showing the first eight devices, the counts and the ring](docs/wall-view.png)

### Around the tool

- The dashboard shows the route, a four-step checklist (connect, configuration, devices, verify) with live counts, and the preload state of each data section with a refresh button per tenant.
- Ctrl K opens a palette for going to any page or finding a device by hostname.
- The Logs page shows the last 500 server log lines with filters. Copies, clones, deletes and migrations are also written to `data/audit.log`.
- Only reads are retried. A read that fails with a server error, a timeout or a dropped connection is tried twice more. A write is sent once, because Sophos can answer 500 and still make the change, so sending it again could make a duplicate. When a create, an addition to a group or the trigger that starts a device move on the sending tenant gets no clear answer, the tool reads the tenant back three times over about 10 seconds, or five times over about 26 seconds for a policy, because Sophos can take about 22 seconds to list a new one. A clone run within a minute of another finds the first copy by its ID instead of making a second. If the change is there, it is reported done, with a note where you acted: in the results list, in the group table on the job page, or, for a device move, at the top of the job page. If not, it is reported failed, and the message says where the tool looked and what it found there, that Sophos can take a while to show a change so this does not prove it failed, and what to do next: for a copy, wait a minute or two and try again, since anything on the destination by then is skipped as already there; for a group addition, preview again; for a device move, look for the job on the Migrations page before starting it again. When the read-back could not read the tenant at all, and for other writes that get no clear answer, the message says the change may still have gone through, so check before trying again. A request Sophos turns away with 429 (too many requests) waits and is sent again, because Sophos did not act on it.

## Prerequisites

- Node.js 22 or newer.
  - Use a patched release: 22.23.4, 24.22.1, 26.12.1 or later.
- Sophos Fusion (formerly Sophos Central) API credentials, either:
  - a Client ID and Client Secret created in each tenant under *Global Settings > API Credentials* (Super Admin role recommended), or
  - one partner or organization credential that manages both tenants.
- For device moves, Device Migration turned on in both tenants under *Global Settings > Device Migration*.

## Quick start

```bash
git clone https://github.com/Aaronjacobs000/sophos-tenant-migration-tool.git
cd sophos-tenant-migration-tool
npm install
npm start
```

Open http://127.0.0.1:3100. The welcome wizard asks for credentials, tests them and saves them.

To use a different port:

```bash
PORT=3200 npm start
```

To run the tests (they use a fake Sophos API and never touch a tenant):

```bash
npm test
```

## Using it from other machines

By default the tool listens on 127.0.0.1, so only the computer it runs on can use it. To let other machines in, set `HOST` in `.env` (or the environment) and restart. `0.0.0.0` listens on every IPv4 network, `::` on IPv6 as well, or give one of the computer's own addresses. `ALLOWED_IPS` says who may use it:

```
HOST=0.0.0.0
ALLOWED_IPS=192.168.1.0/24
```

`ALLOWED_IPS` takes addresses and CIDR subnets, IPv4 or IPv6, comma-separated. Anyone else gets 403 on every page and API call. On the computer running the tool, 127.0.0.1 and localhost always work; its own network address needs to be in the list like any other. Examples:

- `ALLOWED_IPS=192.168.1.0/24`: a /24 LAN.
- `ALLOWED_IPS=192.168.1.25`: one machine.
- `ALLOWED_IPS=100.64.0.0/10`: Tailscale devices (add `fd7a:115c:a1e0::/48` if `HOST` is `::`).

Without `ALLOWED_IPS`, anyone who can reach the port can use the tool, and the server warns about it at startup. An entry that isn't an address or subnet stops the server with an error.

The server also stops with one error line, not a crash, if `HOST` isn't one of this computer's addresses or the port is already in use. The line says which, and what to change.

Browse to `http://<this computer's IP>:3100`; the computer's own IP addresses are accepted. To browse by name, for example a `.local` name or a Tailscale MagicDNS name, add the name to `ALLOWED_HOSTS` (comma-separated).

Caveats:

- No login: anyone allowed has full use of the stored Sophos credentials, and the audit log can't tell users apart.
- Plain HTTP: put Tailscale Serve or Caddy in front if credentials are entered from another machine.
- Behind a reverse proxy on the same machine every client looks like loopback, so restrict access at the proxy instead.

## How device migration works

The Sophos device migration API (`/endpoint/v1/migrations`) uses a two-tenant handshake:

1. Pre-flight: Device Migration must be on in both tenants' Sophos Fusion consoles (*Overview > Global Settings > Device Migration*). The tool reads it with `GET /endpoint/v1/settings/migration` on each, shows the result before you start, and creates no job while either is off. A receiving tenant accepts a receiver job whatever the sending tenant's setting, and that job cannot be deleted through the API, so the check runs first.
2. Receiver job: `POST /endpoint/v1/migrations` on the receiving tenant with `fromTenant` (the sending tenant's ID) and `endpoints` (the device IDs, each once, at most 1000). The response has the job `id`, a handshake `token` and `expiresAt`.
3. Sender trigger: `PUT /endpoint/v1/migrations/{jobId}` on the sending tenant with the same job ID, the `token` and the `endpoints`. This starts the move; it does not create a second job. If the sending tenant refuses it, the receiving job stays until its `expiresAt`, because the API cannot delete a job.
4. Polling: both sides are checked every 10 seconds while Sophos hands devices over and every 30 seconds while they wait to check in, and the browser gets the updates as server-sent events. Each device goes from `pending` to `succeeded` or `failed`. The job's overall status comes from the device results, because the API does not fill in a job-level status.
5. Group membership: `GET /endpoint/v1/migrations/{jobId}/endpoints` returns each moved device's `newId`. The job page adds the new IDs to the destination groups named like the devices' source groups with `POST /endpoint/v1/endpoint-groups/{id}/endpoints`. The source groups are recorded when the job is created. The sending tenant keeps listing the device's old record, offline, after each move in either direction. Each row has a picker of the receiving tenant's groups: it starts on the group with the same name, shows *Pick a group* in amber when there is none, and has *Don't add* to leave a device out. So a device that was in no group on the sending tenant, or that went through a tenant without its group and back, can still be put in the group you choose.
6. Check-in: `succeeded` means Sophos has handed the device over and registered it on the receiving tenant under its `newId`, offline, with `lastSeenAt` equal to `registeredAt`. The device arrives when it next checks in. The tool reads the new records with `GET /endpoint/v1/endpoints?ids=...` and counts a device as checked in once `lastSeenAt` passes `registeredAt` by more than a minute. It matches by ID, never by hostname, because the receiving tenant can hold older records with the same hostname. Sophos records no check-in time, and while a device is online its `lastSeenAt` is the time of the request (measured 27/09/2026), so the check-in falls between the tool's last check that found the device waiting and its first that found it checked in. With the job page open those are 30 seconds apart and the monitor shows *checked in* and the time; when the tool was not checking at the time, for example because no page was open, it shows *first seen checked in* and the time it first saw the device, and hovering shows the window.
7. The 14-day window: devices must check in within 14 days for the move to land. The tool blocks stale devices when you select them and again before it creates the jobs.
8. Tamper protection: a move doesn't need it off. Sophos lists no such prerequisite, and a device moved with it on in testing. The device takes the receiving tenant's setting when it arrives. The pre-flight reads the global setting with `GET /endpoint/v1/settings/tamper-protection` and each selected device's `tamperProtectionEnabled`, and the job records the latter. The check-in read keeps the arrived device's state. A move gives the device a new password from the receiving tenant (seen on a test move on 29/10/2026). The job page's *Tamper protection* card sends `POST /endpoint/v1/endpoints/tamper-protection` with `{ ids, enabled: true, regeneratePassword: true }`, at most 200 IDs a call, only for devices that have checked in and support it. It leaves out `enabled` while the receiving tenant's global setting is off, because a device can't go on then. It reads the records back with `GET /endpoint/v1/endpoints?ids=`, and each new password through `GET /endpoint/v1/endpoints/{id}/tamper-protection`, which shows when the password last changed (the password itself is never kept). A request Sophos answers unclearly is not sent again: the read-back says what happened.
9. Scan: `POST /endpoint/v1/endpoints/scans` with the arrived devices' new IDs, at most 500 a call. The API takes no scan options.
10. Protection package: each arrived record, read with `view=full`, shows `packages.protection` with `assignedId` and `available`, the packages it can move to. The job page's card sends `PATCH /endpoint/v1/settings/assigned-software/packages` with `{ computer: { ids, protectionAssignedId } }` or `{ server: { ... } }`, at most 1000 IDs a section, and Sophos answers with `updated` and `errors`. The tool then reads `assignedId` back.

The tool works in both directions, source to destination and back.

### Tamper protection and failed moves

You don't need to turn off tamper protection to move devices, and the tool never turns it off. When a device can't move through the API, for example an agent too old to migrate, the fallback is to register it to the new tenant by hand. On Windows that is `SophosSetup.exe --registeronly`, which needs tamper protection off on the device. For those devices only:

1. In Sophos Fusion on the tenant the device is in now, open the device and turn tamper protection off.
2. Register it to the new tenant by hand.
3. Once it shows in the new tenant, turn tamper protection back on there, with a new password.

A device left with tamper protection off is easier to tamper with, so keep a list of the devices you turned it off for and check each one off.

## Project layout

```
backend/
  src/
    server.ts                    # Express entry point, route mounting, static files
    state.ts                     # App state, direct and partner mode contexts
    log.ts                       # Ring-buffer logger with secret masking
    config/                      # .env read and write, credential checks and masking, HOST and ALLOWED_IPS
    sophos/
      constants.ts               # Sophos auth URL, global API host and Fusion GraphQL URL
      tenant-context.ts          # Direct and partner tenant contexts
      auth/token-manager.ts      # OAuth2 client credentials and refresh (from sophos-mcp)
      client/
        sophos-client.ts         # HTTP client with read retries, rate limits, region routing (from sophos-mcp)
        fusion-client.ts         # Sophos Fusion GraphQL client for AI Defense (from sophos-mcp)
        tenant-resolver.ts       # /whoami, tenant list, regional host cache (from sophos-mcp)
      types/                     # API response types
      api/                       # One wrapper per API: policies, groups, exclusions,
                                 # endpoints, migrations, web filters, runtime detection
                                 # profiles, licences, settings, tamper protection, scans,
                                 # AI Defense policies
    routes/                      # Express routes
    services/                    # Policy, group, exclusion, web filter and AI Defense copies, device
                                 # migration, group membership, tamper protection and scans
                                 # after arrival, pre-flight, licence and tamper protection checks
    compare/json-diff.ts         # Small structural diff
    compare/policy-pairing.ts    # Pairs source and destination policies by type and name
    middleware/                  # Client and host checks, requireConfigured, sideParam, JSON-only guards, errorHandler

frontend/                        # Plain HTML and ES modules, no build step
  *.html                         # One page per screen
  css/base.css                   # Design tokens; the accent is one variable, --accent
  css/components.css             # Shell, cards, tables, tags and page styles
  js/                            # One module per page, plus nav, icons and shared helpers
  fonts/                         # Inter and Geist Mono, with their licences

test/                            # node:test suites against a fake Sophos API

docs/                            # README screenshots (made against the fake API)

data/                            # Created at run time, not committed
  migration-jobs.json            # Local migration jobs
  migration-jobs.auto-backup.json # Copy saved with each job save, to recover a damaged jobs file
  job-credentials.json           # Each job's credentials, encrypted (key kept outside the repo)
  job-credentials.auto-backup.json # Copy saved with each credential save, to recover a damaged file
  audit.log                      # Copies, clones, deletes and migrations

.env                             # Not committed, managed by the UI
.env.example                     # Template with every supported key
```

## Security

- By default the server listens on **127.0.0.1 only**, so it is not reachable from the network. `HOST` and `ALLOWED_IPS` open it to chosen machines; see [Using it from other machines](#using-it-from-other-machines).
- It answers only requests addressed to `127.0.0.1` or `localhost`, and takes a change only from a page on one of those, so a website can't drive it by pointing its own name at 127.0.0.1 (DNS rebinding). When `HOST` opens it to the network, the computer's own IP addresses are accepted too, because a rebinding attack needs a name. A change must also come from a page on the tool's own port, so another web app on the same computer can't make one.
- The tool has no sign-in of its own. Anyone who can reach it can use it, which means acting with the credentials in `.env` and the ones stored with jobs. Everyone who uses one copy shares its connection and its jobs, and the audit log does not record who made a change.
- To share it with a team, run it on a server behind your own sign-in, for example a reverse proxy with single sign-on on the same server that forwards to `127.0.0.1:3100`. If the proxy passes on its own host name, add that name to `ALLOWED_HOSTS` in `.env` (comma-separated). If it sends `127.0.0.1:3100` as the host instead, add the name too, and serve it on port 443 or 80.
- Changes need a JSON request, or a PUT, PATCH or DELETE, which a browser sends to 127.0.0.1 for another site only after a CORS preflight that the server never answers. So a page on another site can't make a change by posting a form. Adding moved devices to groups, changing their tamper protection and asking them to scan also need `dryRun` set to `true` or `false`, and the tamper protection change needs each option stated too.
- Tamper protection passwords: the tool reads a device's tamper protection only to see when its password last changed. The password is never shown, logged or saved.
- Credentials are stored in **plain text** in `.env` at the repo root. Run the tool only on a trusted workstation with full-disk encryption, and do not commit, back up or sync `.env` to cloud drives. `.gitignore` excludes it.
- The API never returns secrets. The credentials page shows masked values.
- A device move's handshake token is used once, for the sender trigger. It is not saved in `data/migration-jobs.json`, and the Logs page, `/api/logs` and error messages mask it.
- Each migration job stores the credentials it needs to check its progress later, so it keeps working after the tool is pointed at other tenants:
  - They are encrypted with AES-256-GCM in `data/job-credentials.json`, with a copy in `data/job-credentials.auto-backup.json` (both mode 0600). There is one entry per API credential, shared by every job that used it, and jobs refer to it by an opaque ID.
  - The 256-bit key is created on first use in `~/.sophos-tenant-migration-tool/job-credentials.key` (mode 0600, in a 0700 folder), outside the repo, so copying, syncing or sharing the repo or `data/` does not expose a secret. On Windows that is `%USERPROFILE%\.sophos-tenant-migration-tool\job-credentials.key`. Set `JOB_CREDENTIALS_KEY_FILE` to keep the key somewhere else.
  - No route returns them, and the job page and `/api/migrate/devices/jobs` only say whether they are stored. They are masked in logs and error messages.
  - Limits: anyone who can read both the key and `data/` as your user can decrypt them, the same trust as the plain-text `.env`. On Windows the file modes are not enforced, so rely on the user profile's own permissions. If the key is lost (another computer, or the file deleted), jobs say their credentials can't be read, and you can attach them again.
  - The job page has *Remove stored credentials*. Use it once a job has finished; an entry no job uses is deleted. The tool's own `.env` is not changed.
  - They are stored rather than read from `.env` because `.env` holds only the pair the tool points at now, so a reference into it would break, or point at the wrong tenants, as soon as the tool is repointed.
- Policy clones, exclusion and web filtering copies, device migrations, group membership, tamper protection changes and scans can be run as a dry run first from the page, which returns what would be created or changed without touching the destination. The API accepts `dryRun` on group copies too.
- Every write to a tenant, from the pages or straight through the API (copies, clones, creates, updates, deletes and migrations), is recorded in `data/audit.log` with a timestamp, ID, side, tenant ID, resource and result, including writes Sophos refuses. If an entry can't be written, for example because OneDrive or antivirus held the file past the retries, the write's own result still shows, with a warning, and the entry goes to the Logs page.
- Deleting a policy, group or exclusion asks for confirmation twice. Overwriting a policy asks once.

## Credits

The core Sophos API client code (OAuth2 token manager, HTTP client with read retries and rate limiting, tenant resolver with regional routing) is vendored from [sophos-mcp](https://github.com/Aaronjacobs000/sophos-mcp) (formerly sophos-central-mcp, MIT License). The Inter and Geist Mono fonts are bundled under the SIL Open Font License. See [ATTRIBUTIONS.md](ATTRIBUTIONS.md).

## License

MIT. See [LICENSE](LICENSE).
