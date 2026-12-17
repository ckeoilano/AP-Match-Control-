## **Project Goal**

Build a premium, modern, and responsive pickleball tournament management website with a complete player registration system, tournament administration dashboard, and scalable infrastructure for managing tournament operations.

The platform should support multiple tournaments, configurable categories and age brackets, player and team registration, match scheduling, umpire scoring, match verification, and live tournament standings.

The architecture and database must already account for the planned features to minimize major restructuring during future development.

## **Technology Stack**

* **Frontend:** React  
* **Language:** TypeScript  
* **Build Tool:** Vite  
* **Backend, Database, and Authentication:** Supabase  
* **Database:** PostgreSQL  
* **Real-Time Updates:** Supabase Realtime  
* **File Storage:** Supabase Storage  
* Hosting: Vercel

Project Features 

## 1\. Users and Access

| User | What they can do |
| :---- | :---- |
| Super Admin (developer) | Access and manage all tournaments |
| Tournament Handler | Manage only their assigned tournament, on its own subdomain |
| Umpire | Use a personal link, pick a court, score matches |
| Player | View schedule, live board, standings and match history; verify final scores |

The public landing page lists all tournaments being held.

## **2\. Tournament Management**

* Create, edit, publish, activate, deactivate and archive tournaments.  
* Keep each tournament’s data and settings separate, with its own subdomain.  
* Set categories, divisions and age brackets, with eligibility limits and rules for each.  
* Set scoring rules per category. Default: side-out to 11, win by 2\.  
* Set the number of courts, match duration, start and end times, and awarding time.

## **3\. Player Import and Records**

* Import players and doubles pairs from Excel, using a downloadable template.  
* Preview the import and flag duplicates, missing details and invalid categories.  
* Let admins correct errors before confirming, then show an import summary and history.  
* Edit a player’s category, division, age bracket or partner at any stage. Affected lineups and schedules are flagged for review.

## **4\. Lineup and Bracket Generation**

* Generate lineups per category, division and age bracket.  
* Let admins set the maximum pairs for each, and size pools to the actual entries. For example, with a maximum of 8 and only 5 entries, use one pool, not two.  
* Run round robin per pool, then semifinals, a gold match and a bronze match.  
* Qualifiers (proposed default): top 4 from a single pool, or top 2 from each of two pools.  
* Let admins rearrange pools and matchups, then verify them before they are final.

## **5\. Match Scheduling**

The system creates an estimated schedule that uses as many courts as possible without player conflicts.

**Scheduling rules**

1. No player or pair is booked in two matches at once, including players entered in several categories.  
2. Waiting time between a player’s matches is at most 20 minutes. Admins can override this, and every longer wait is flagged. The scheduler still keeps waits and idle courts as low as possible.  
3. Matches respect the start time, match duration and court count set by admins.  
4. Time is allowed for players to move between courts.  
5. Time is reserved for semifinals, gold and bronze matches.  
6. Awarding is scheduled either after each category division or at the end of all games.

**Calendar editor**

* Calendar view by court and time, similar to Google Calendar.  
* Color-coded by category and division.  
* Drag and drop to move matches; double-click to edit details.  
* Warnings when a change causes a conflict or breaks a rule.

**Publishing**

* Admins verify the schedule before it is published.  
* Players view it by category, division, age bracket, court or name.  
* Admins can print the full schedule.

## **6\. Umpire Management and Scoring**

* Register umpires before the tournament, each with a personal link.  
* Show the Tournament Handler which umpires are available, busy or off duty.  
* Umpire home screen: overview of all courts and the next queued game, then select a court.  
* Entering a court notifies the admin to call the players.  
* Scoring page with live score sync.  
* One player from each pair verifies and signs the final score. A match can be ended before this to free the court, but it stays “Pending Signature” until signed.  
* Players can dispute a score; the head umpire reviews and resolves it.  
* The umpire ends the game only when players leave the court, which signals hosts to call the next match.  
* Record who umpired each match and every score change.

## **7\. Match Control and Live Board**

* TV display of all courts, ongoing games and live scores.  
* A button for Tournament Handlers to call players, shown on the board and on players’ phones.  
* Match statuses: Upcoming, Called, In Progress, Completed, Delayed and Cancelled.  
* The estimated schedule adjusts automatically when games finish early or run late.  
* Handlers can move matches to another court or time.

## **8\. Check-in, Standings and Match History**

* A QR code at the registration booth records attendance and opens the live standings.  
* Imported players confirm their name at check-in.  
* Live standings per category, division, age bracket and pool, separate from the TV board.  
* Match history per player and pair, with opponents, scores and match times.  
* Tiebreakers (proposed default): wins, head-to-head, point difference, then points scored.

## **9\. Winners Display**

* Show gold, silver and bronze winners for each category, division and age bracket.

## **10\. Admin Dashboard and Security**

* Secure sign-in and role-based permissions.  
* Dashboard of check-ins, ongoing matches, court availability and tournament progress.  
* Activity log of important admin actions.  
* All screens stay in sync in real time.

## **11\. Future Features**

* Online registration for singles and doubles, with configurable forms and registration periods.  
* Registration approval, status notifications and record export.  
* Payment QR code, receipt upload and verification (Pending, Verified, Rejected, Refunded).

**SUPABASE CONNECTION (REQUIRED)**  
\================================================

Use these Supabase credentials:

VITE\_SUPABASE\_URL=PASTE\_YOUR\_SUPABASE\_URL\_HERE  
VITE\_SUPABASE\_ANON\_KEY=PASTE\_YOUR\_PUBLISHABLE\_KEY\_HERE

Important rules:  
\- Use these values as environment variables  
\- Do NOT hardcode them directly inside components  
\- Create a Supabase client in: src/lib/supabase.ts  
\- Use:  
  import.meta.env.VITE\_SUPABASE\_URL  
  import.meta.env.VITE\_SUPABASE\_ANON\_KEY

\================================================  
**HOSTING-READY PROJECT**  
\================================================

Static website: Supabase is the backend, and npm run build publishes the dist folder (for example as a Vite web app on Hostinger).

\- React \+ Vite client only: no Express, server.js or other server code.  
\- No Gemini or other AI API. Remove unused starter code and packages (for example @google/genai, express, dotenv) and any server-side AI capability in metadata.json.  
\- Only two environment variables, VITE\_SUPABASE\_URL and VITE\_SUPABASE\_ANON\_KEY: list exactly these in .env.example (no GEMINI\_API\_KEY or APP\_URL).  
\- Minimal, mutually compatible dependencies; don't pin a separate esbuild or other build tool (Vite brings its own). Plain npm install and npm run build must succeed, without \--force or \--legacy-peer-deps.  
\- Set "engines" in package.json to the Node.js versions the installed Vite supports.  
\- Add public/.htaccess as a single-page-app fallback (existing files as they are, every other path to index.html) so /admin still loads after a refresh on Apache/LiteSpeed hosting such as Hostinger.  
\- npm run build must write index.html, the JS and CSS assets, .htaccess and every image the site uses into dist.

**Data base Schema**

## 1\. Design Principles

* **One source of truth.** Each fact is stored once. Standings and dashboards are calculated from match results.  
* **Tournament isolation.** Every tournament-owned record carries tournament\_id, even when it could be reached through another table.  
* **History is preserved.** Scores, approvals and schedule changes are added as records, not silently overwritten.  
* **Configuration over code.** Pool sizes, wait limits, scoring formats and awarding rules are data.  
* **Operations and analytics are separate.** Live tables are normalized; reporting uses a star-schema warehouse.

## 2\. Table Overview

| Module | Tables | Count | Release |
| :---- | :---- | :---- | :---- |
| A. Identity and access | user\_profiles, user\_roles, access\_links | 3 | 1 |
| B. Tournament setup | tournaments, tournament\_settings, categories, divisions, age\_brackets, events, match\_formats, courts | 8 | 1 |
| C. Players and entries | players, player\_private\_details, entries, entry\_players, player\_imports, player\_import\_rows, check\_ins | 7 | 1 |
| D. Draws and matches | pools, pool\_entries, matches, match\_participants | 4 | 1 |
| E. Scheduling | schedule\_versions, schedule\_blocks, schedule\_items | 3 | 1 |
| F. Umpiring and live play | umpires, umpire\_availability, match\_umpires, match\_games, score\_events, score\_verifications, match\_challenges, player\_calls | 8 | 1 |
| G. Results | standings, event\_awards | 2 | 1 |
| H. Audit | activity\_logs | 1 | 1 |
| I. Payments and discounts | payment\_methods, payments, payment\_allocations, payment\_verifications, payment\_receipts, discounts, discount\_events, registration\_discounts | 8 | 2 |

## 3\. Shared Conventions

* Every table has a UUID primary key named id, plus created\_at and updated\_at.  
* Timestamps are stored in UTC and displayed in the tournament’s time zone.  
* Editable records have a version number, so two admins cannot overwrite each other unnoticed.  
* Important records use deleted\_at (soft delete) instead of permanent removal.  
* Fields ending in \_id are foreign keys to the table named.

## A. Identity and Access

### user\_profiles

People who sign in. Players do not need an account.

| Field | Type | Description |
| :---- | :---- | :---- |
| auth\_user\_id | UUID | Link to Supabase Authentication, unique |
| full\_name | Text | Complete name |
| email | Text | Unique, case-insensitive |
| contact\_number | Text | Optional |
| account\_status | Choice | Active, Suspended, Deactivated |

### user\_roles

| Field | Type | Description |
| :---- | :---- | :---- |
| user\_id | UUID | user\_profiles |
| role | Choice | Super Admin, Tournament Handler, Match Control, Head Umpire, Umpire |
| tournament\_id | UUID | Required for every role except Super Admin |
| assigned\_by | UUID | Who granted the role |
| revoked\_at | Timestamp | Empty while the role is active |

### access\_links

Personal links for umpires and QR codes for check-in and player views.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | Limits the link to one tournament |
| purpose | Choice | Umpire, Check-in, Player View |
| umpire\_id | UUID | Set for umpire links |
| player\_id | UUID | Set for a personal player view |
| token\_hash | Text | Only a hash is stored, never the link itself |
| expires\_at | Timestamp | Normally shortly after the tournament ends |
| revoked\_at | Timestamp | Disables a lost or shared link |
| last\_used\_at | Timestamp | Helps detect misuse |

## B. Tournament Setup

### tournaments

| Field | Type | Description |
| :---- | :---- | :---- |
| name | Text | Official name |
| slug | Text | Unique URL name |
| subdomain | Text | Unique; reserved words such as www and admin are blocked |
| description, organizer | Text | Public details |
| venue\_name, venue\_address | Text | Location |
| time\_zone | Text | For example Asia/Manila |
| start\_date, end\_date | Date | Event dates |
| registration\_opens\_at, registration\_closes\_at | Timestamp | Used when online registration arrives |
| banner\_path | Text | Storage location |
| status | Choice | Draft, Published, Registration Open, Registration Closed, Ongoing, Completed, Cancelled, Archived |
| created\_by | UUID | user\_profiles |

### tournament\_settings

One row per tournament.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | Unique |
| day\_start\_time, day\_end\_time | Time | Playing window |
| max\_wait\_minutes | Number | Default 20; an override is flagged |
| court\_transfer\_minutes | Number | Time for players to move courts |
| min\_rest\_minutes | Number | Rest between a player’s matches |
| awarding\_mode | Choice | Per Event or End of Tournament |
| awarding\_minutes | Number | Time reserved per ceremony |
| allow\_multiple\_events | Yes/No | A player may join several events |
| require\_score\_signature | Yes/No | Result stays pending until signed |

### categories

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| name | Text | For example Mixed Doubles |
| play\_type | Choice | Singles or Doubles |
| gender\_rule | Choice | Men, Women, Mixed, Open |
| display\_order | Number | Order on screens |

### divisions

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| name | Text | Skill level, such as Beginner or Intermediate |
| eligibility\_notes | Text | Limits for this level |
| display\_order | Number | Order on screens |

### age\_brackets

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| name | Text | For example 18+ or Under 18 |
| min\_age, max\_age | Number | Either may be empty |
| age\_reference\_date | Date | Date used to compute age |

### events

One playable competition: category \+ division \+ age bracket. Draws, schedules and standings attach here.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| category\_id, division\_id, age\_bracket\_id | UUID | Unique together within a tournament |
| match\_format\_id | UUID | Default scoring rules |
| max\_entries, min\_entries | Number | Capacity and minimum to run |
| max\_pool\_size | Number | Set by admins; pools follow actual entries |
| qualifiers\_per\_pool | Number | Entries that reach the semifinals |
| has\_bronze\_match | Yes/No | Whether third place is played |
| estimated\_match\_minutes | Number | Used by the scheduler |
| calendar\_color | Text | Color on the schedule |
| registration\_fee | Money | Used in Release 2 |
| status | Choice | Setup, Draw Ready, Verified, Ongoing, Completed, Cancelled |

### match\_formats

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| name | Text | For example Pool Play |
| scoring\_type | Choice | Side-out or Rally |
| target\_score | Number | Default 11 |
| win\_by | Number | Default 2 |
| score\_cap | Number | Optional upper limit |
| best\_of | Number | 1 or 3 games |

### courts

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| name | Text | Court 1, Court 2 |
| display\_order | Number | Calendar column order |
| is\_active | Yes/No | A court can be closed mid-event |

## C. Players and Entries

### players

Public-safe identity, reusable across tournaments.

| Field | Type | Description |
| :---- | :---- | :---- |
| user\_id | UUID | Optional account, unique when set |
| first\_name, middle\_name, last\_name | Text | Legal name |
| display\_name | Text | Shown on boards and standings |
| photo\_path | Text | Optional |
| status | Choice | Active, Inactive, Merged |
| merged\_into\_player\_id | UUID | Keeps history when duplicates are merged |

### player\_private\_details

Kept apart so public screens can never read it.

| Field | Type | Description |
| :---- | :---- | :---- |
| player\_id | UUID | One row per player |
| email, contact\_number | Text | Contact details |
| date\_of\_birth | Date | Age eligibility |
| gender | Choice | Category eligibility |
| guardian\_name, guardian\_contact | Text | For players under 18 |
| consent\_recorded\_at | Timestamp | Data privacy consent |
| emergency\_contact\_name, emergency\_contact\_number | Text | Emergencies |

### entries

One competitor in one event: a single player or a doubles pair.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, event\_id | UUID | Where the entry competes |
| reference\_code | Text | Unique, readable number |
| team\_name | Text | Optional |
| seed | Number | Optional, for balancing pools |
| status | Choice | Pending, Approved, Rejected, Waitlisted, Withdrawn, Cancelled |
| source | Choice | Excel Import, Admin, Online |
| reviewed\_by, reviewed\_at | UUID, Timestamp | Approval trail |
| admin\_remarks | Text | Internal notes |

### entry\_players

| Field | Type | Description |
| :---- | :---- | :---- |
| entry\_id | UUID | entries |
| player\_id | UUID | players |
| position | Number | 1 or 2 |
| is\_primary\_contact | Yes/No | Main contact |

### player\_imports

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, uploaded\_by | UUID | Target and uploader |
| file\_name, file\_path | Text | Private storage |
| file\_hash | Text | Detects the same file uploaded twice |
| status | Choice | Uploaded, Processing, Preview Ready, Completed, Completed with Errors, Failed |
| total\_rows, valid\_rows, invalid\_rows, imported\_rows, skipped\_rows | Number | Summary |

### player\_import\_rows

Staging area: nothing reaches live tables until confirmed.

| Field | Type | Description |
| :---- | :---- | :---- |
| import\_id, row\_number | UUID, Number | Source position |
| raw\_data | Structured data | Original row, unchanged |
| parsed\_data | Structured data | Cleaned values |
| validation\_status | Choice | Valid, Invalid, Duplicate, Warning |
| validation\_errors | List | What to fix |
| matched\_player\_id | UUID | Possible existing player |
| action | Choice | Create, Update, Skip, Review |
| resulting\_entry\_id | UUID | Entry created from the row |

### check\_ins

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, player\_id | UUID | Unique together per day |
| check\_in\_date | Date | Attendance day |
| checked\_in\_at | Timestamp | Arrival time |
| method | Choice | QR or Manual |
| recorded\_by | UUID | Staff member, if manual |

## D. Draws and Matches

### pools

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, event\_id | UUID | Parent event |
| name | Text | Pool A, Pool B |
| display\_order | Number | Order on screens |
| verified\_by, verified\_at | UUID, Timestamp | Admin approval of the draw |

### pool\_entries

| Field | Type | Description |
| :---- | :---- | :---- |
| pool\_id, entry\_id | UUID | An entry sits in one pool per event |
| position | Number | Slot in the pool |

### matches

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, event\_id | UUID | Parent event |
| pool\_id | UUID | Empty for playoff matches |
| stage | Choice | Round Robin, Semifinal, Bronze, Gold |
| round\_number, match\_number | Number | Order and readable label |
| match\_format\_id | UUID | Scoring rules |
| status | Choice | Upcoming, Called, In Progress, Pending Signature, Completed, Delayed, Cancelled, Forfeited, Disputed |
| court\_id | UUID | Actual court used |
| actual\_start\_at, actual\_end\_at | Timestamp | Recorded from the umpire |
| court\_released\_at | Timestamp | Players have left; next match can be called |
| winner\_entry\_id | UUID | Set from the result |
| version | Number | Protects against conflicting updates |

### match\_participants

Two rows per match. Lets playoffs be scheduled before the players are known.

| Field | Type | Description |
| :---- | :---- | :---- |
| match\_id | UUID | matches |
| side | Choice | A or B |
| entry\_id | UUID | Empty until qualified |
| source\_type | Choice | Direct Entry, Pool Rank, Winner of Match, Loser of Match |
| source\_pool\_id, source\_rank | UUID, Number | For example Pool A, rank 1 |
| source\_match\_id | UUID | Match that feeds this slot |

## E. Scheduling

### schedule\_versions

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| version\_number | Number | 1, 2, 3 |
| status | Choice | Draft, Verified, Published, Superseded |
| generation\_settings | Structured data | Rules used to generate it |
| verified\_by, verified\_at, published\_at | UUID, Timestamp | Approval trail |

### schedule\_blocks

Time that is not a match.

| Field | Type | Description |
| :---- | :---- | :---- |
| schedule\_version\_id | UUID | schedule\_versions |
| block\_type | Choice | Awarding, Break, Court Closed, Buffer |
| court\_id, event\_id | UUID | Optional scope |
| starts\_at, ends\_at | Timestamp | Time range |

### schedule\_items

The calendar entry for a match. The planned time and live estimate are stored separately.

| Field | Type | Description |
| :---- | :---- | :---- |
| schedule\_version\_id, match\_id | UUID | One item per match per version |
| court\_id | UUID | Planned court |
| planned\_start\_at, planned\_end\_at | Timestamp | Published plan |
| estimated\_start\_at, estimated\_end\_at | Timestamp | Updated as games finish |
| is\_locked | Yes/No | Automatic rescheduling will not move it |
| rule\_flags | List | Long wait, player overlap, short rest, outside hours |
| override\_reason, overridden\_by | Text, UUID | Why a rule was overridden |

## F. Umpiring and Live Play

### umpires

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id | UUID | tournaments |
| user\_id | UUID | Optional account |
| display\_name, contact\_number | Text | Identification |
| is\_head\_umpire | Yes/No | Can resolve challenges |
| status | Choice | Available, Assigned, On Break, Off Duty |

### umpire\_availability

| Field | Type | Description |
| :---- | :---- | :---- |
| umpire\_id | UUID | umpires |
| available\_from, available\_until | Timestamp | Duty period |

### match\_umpires

Records who officiated each match, including replacements.

| Field | Type | Description |
| :---- | :---- | :---- |
| match\_id, umpire\_id | UUID | Assignment |
| court\_id | UUID | Court supervised |
| assigned\_at, released\_at | Timestamp | Duration of duty |

### match\_games

| Field | Type | Description |
| :---- | :---- | :---- |
| match\_id, game\_number | UUID, Number | Unique together |
| score\_a, score\_b | Number | Current or final score |
| serving\_side | Choice | A or B |
| server\_number | Number | 1 or 2 in side-out doubles |
| is\_final | Yes/No | Game finished |

### score\_events

Append-only log of every rally and correction.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, match\_id | UUID | Context |
| game\_number, sequence\_number | Number | Exact order |
| event\_type | Choice | Point, Side-out, Undo, Timeout, Correction, Forfeit |
| score\_a\_after, score\_b\_after | Number | Score after the event |
| recorded\_by\_umpire\_id | UUID | Who tapped it |
| client\_event\_id | UUID | Unique; a resend after weak signal is counted once |
| recorded\_at, received\_at | Timestamp | Device time and server time |

### score\_verifications

| Field | Type | Description |
| :---- | :---- | :---- |
| match\_id, entry\_id | UUID | One signature per side |
| signed\_by\_player\_id | UUID | Player from the pair |
| signature\_path | Text | Private storage |
| signed\_score | Structured data | Score exactly as signed |
| signed\_at | Timestamp | When signed |
| voided\_at | Timestamp | Set if the score is later corrected |

### match\_challenges

| Field | Type | Description |
| :---- | :---- | :---- |
| match\_id, raised\_by\_entry\_id | UUID | Disputed match |
| reason | Text | Player’s concern |
| status | Choice | Open, Under Review, Upheld, Rejected |
| resolved\_by, resolved\_at | UUID, Timestamp | Head umpire decision |
| resolution\_notes | Text | Explanation |

### player\_calls

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, match\_id, court\_id | UUID | What is being called |
| called\_by, called\_at | UUID, Timestamp | Handler action |
| call\_number | Number | First, second, final call |
| acknowledged\_at | Timestamp | Players arrived |

## G. Results

### standings

A rebuildable summary. Nobody edits it by hand.

| Field | Type | Description |
| :---- | :---- | :---- |
| tournament\_id, event\_id, pool\_id, entry\_id | UUID | Scope |
| played, wins, losses | Number | Record |
| points\_for, points\_against | Number | Point difference is derived |
| rank | Number | After tiebreakers |
| tiebreak\_note | Text | Why ties were split |
| calculated\_at | Timestamp | Freshness |

### event\_awards

| Field | Type | Description |
| :---- | :---- | :---- |
| event\_id, entry\_id | UUID | Winner |
| medal | Choice | Gold, Silver, Bronze |
| confirmed\_by, awarded\_at | UUID, Timestamp | Ceremony record |

## H. Audit

### activity\_logs

| Field | Type | Description |
| :---- | :---- | :---- |
| actor\_user\_id, actor\_umpire\_id | UUID | Who acted |
| tournament\_id | UUID | Where |
| action, entity\_type, entity\_id | Text, Text, UUID | What changed |
| previous\_data, new\_data | Structured data | Before and after, with sensitive values masked |
| ip\_address | Text | Optional |

## I. Payments and Discounts (Release 2\)

These add to entries without changing Release 1 tables. Release 2 also adds fee, discount, amount paid and balance fields to entries.

| Table | Key fields | Purpose |
| :---- | :---- | :---- |
| payment\_methods | tournament\_id, name, account\_name, account\_number (encrypted), qr\_path, instructions, is\_active | GCash, Maya or bank details |
| payments | tournament\_id, payment\_method\_id, submitted\_by, amount, reference\_number, paid\_on, status | One submission; may cover several entries |
| payment\_allocations | payment\_id, entry\_id, amount | Splits a payment across entries |
| payment\_verifications | payment\_id, reviewed\_by, decision, previous\_status, new\_status, remarks | Append-only review history |
| payment\_receipts | payment\_id, file\_name, file\_path (private), uploaded\_by, status | Uploaded proof |
| discounts | tournament\_id, name, code, type, value, application\_type, minimums, maximum, validity dates, is\_stackable, max\_uses | Discount rules |
| discount\_events | discount\_id, event\_id | Events a discount applies to |
| registration\_discounts | entry\_id, discount\_id, original\_fee, discount\_amount, final\_fee, applied\_at | Snapshot of what was applied |

* Payment status is Pending Verification, Verified, Rejected or Refunded.  
* Fees are saved on the entry when submitted, so later price changes do not alter it.  
* Allocations cannot exceed the verified payment amount.  
* Money uses exact decimals with a currency code, never floating-point numbers.

## 4\. Relationships

![core table relationships]()

core table relationships

Each arrow points from one record to the many that depend on it. Results feed standings and event\_awards, and score\_verifications sign off each match.

## 5\. Data Integrity Rules

| Area | Rule enforced by the database |
| :---- | :---- |
| Tournament isolation | Child records must belong to the same tournament as their parent |
| Entries | Singles has exactly one player; doubles exactly two |
| Duplicates | A player cannot enter the same event twice |
| Matches | Two different entries; the winner must be one of them |
| Scores | No negative scores; final score must satisfy the match format |
| Courts | Only one active match per court |
| Umpires | Only one active match per umpire |
| Player conflicts | Checked when scheduling and when calling; a planned overlap can be overridden only with a logged reason, and nobody can be in two live matches |
| Publishing | Only one published schedule version per tournament |
| Standings | Count signed results; unsigned results show as provisional (proposed default) |
| Atomic changes | Ending a match updates result, standings, next participants and court together, or not at all |

## 6\. Security

### Access by role

Row Level Security is enabled on every table and denies access unless a rule allows it.

| Role | Read | Write |
| :---- | :---- | :---- |
| Super Admin | Everything | Everything, with audit logging |
| Tournament Handler | Own tournament | Own tournament |
| Match Control | Own tournament, no private details | Calls, courts, schedule moves |
| Head Umpire | Own tournament matches | Challenge decisions, score corrections |
| Umpire | Courts, queue, assigned matches | Scores for assigned matches only |
| Player or public | Published schedules, live scores, standings | Signature or challenge for their own match only |

### Protection

* Public screens read limited views that exclude contact details, birth dates and remarks.  
* A handler sees a player’s private details only if that player is entered in their tournament.  
* Link and QR requests go through server functions that check the token; the browser never gets the master database key.  
* Booth QR check-in requires a second confirmation, so a shared photo of the code cannot mark attendance alone.  
* Super Admin and Handler accounts use multi-factor sign-in.  
* Receipts, signatures and import files sit in private storage with short-lived links.  
* Sign-in, link and check-in requests are rate limited.  
* Uploaded spreadsheets are checked for type, size and formula injection.  
* Personal data follows the Philippine Data Privacy Act of 2012: consent, limited collection, a retention period and deletion on request by anonymizing the player.

## 7\. Scaling and Reliability

* **Indexes:** tournament\_id with status or time, match\_id with sequence number, and every frequently joined foreign key.  
* **Realtime:** one channel per tournament, sending only changed matches, courts and calls.  
* **Public traffic:** cache published schedules and standings so spectators do not load the live tables.  
* **Weak venue signal:** umpire devices queue score events and resend them safely.  
* **Growth:** partition score\_events and activity\_logs by date only when their size slows queries.  
* **Connections:** use connection pooling during events.  
* **Recovery:** daily backups, point-in-time recovery where the hosting plan allows, a tested restore, and a printed schedule as fallback.  
* **Change control:** versioned migrations, with separate development, testing and live databases.

## 8\. Expansion

| Future need | How it fits |
| :---- | :---- |
| Online registration and payments | Module I plugs into entries |
| New formats such as double elimination | New stage values and participant source links |
| Team competitions | Add a team table above entries |
| Player rankings across tournaments | players is already shared across events |
| Many organizers | Add an organizations table above tournaments |
| Notifications by SMS or email | Add notification and delivery tables |

## 9\. Analytics Warehouse

A separate reporting schema, loaded nightly and when a tournament closes. It is not needed for Release 1; database views are enough until reports slow down live use.

| Fact table | One row per | Main measures |
| :---- | :---- | :---- |
| fact\_match | Completed match | Duration, start delay, point margin |
| fact\_score\_event | Score event | Rallies and scoring runs |
| fact\_court\_usage | Court per hour | Busy and idle minutes |
| fact\_player\_wait | Gap between a player’s matches | Wait minutes, limit exceeded |
| fact\_entry | Entry | Entries, attendance, withdrawals |
| fact\_payment | Payment allocation (Release 2\) | Amount, discount, refund |

* **Dimensions:** date, time of day, tournament, event, court, player, umpire.  
* **History:** event and tournament dimensions keep past versions when settings change.  
* **Privacy:** players appear under surrogate keys, with age group instead of birth date and no contact details.  
* **Quality checks:** row counts and score totals must match the live database after each load.

CREATIVE DIRECTION 

**Style signature:** Oversized condensed headlines over full-bleed action photography, one electric chartreuse for action, teal and aqua for calm, soft rounded cards and pill buttons.

**How to read this:** palette hexes come from the card's labels. Reference colors and area shares were sampled from the screenshots. Fonts, sizes, spacing, radii and motion are estimates or proposals, because screenshots carry no CSS.

---

## **1\. Color**

### **1.1 Core palette**

| Token | Name | Hex | OKLCH | Role |
| ----- | ----- | ----- | ----- | ----- |
| chartreuse | Neon Chartreuse | \#E4FF1A | oklch(0.948 0.216 117.3) | Primary action, highlights, one hero block per page |
| teal | Stormy Teal | \#127475 | oklch(0.509 0.082 196.0) | Secondary color, links and accents on light, feature bands |
| shadow | Shadow Grey | \#272838 | oklch(0.283 0.029 281.6) | Ink on light, cards on dark |
| aqua | Icy Aqua | \#B1E4E3 | oklch(0.883 0.052 194.7) | Soft surfaces, secondary text on dark |
| mint | Frosted Mint | \#E4FFE6 | oklch(0.974 0.043 147.3) | Light page background |

Supporting neutrals: night \#06070B (the card's own backdrop, sampled) for dark heroes and footers, and \#FFFFFF for inputs and raised cards.

### **1.2 Proportion (proposed)**

| Light page | Dark section |
| ----- | ----- |
| Mint and white 60% | Night 60% |
| Shadow 20% | Shadow 20% |
| Teal 10% | Aqua and mint text 10% |
| Chartreuse 7% | Chartreuse 10% |
| Aqua 3% |  |

In the references, lime covers about 5% of PurePass, 6% of SportHead and 26% of Zentro (sampled; Zentro's figure is its whole presentation image). Stay at the low end for product pages. Use the Zentro level only for campaign pages.

### **1.3 Approved pairings**

| Text on background | Contrast | Use |
| ----- | ----- | ----- |
| Shadow on mint | 13.65:1 | Body and headings |
| Shadow on chartreuse | 12.87:1 | Primary buttons |
| Shadow on aqua | 10.42:1 | Soft cards |
| White on shadow | 14.51:1 | Dark cards |
| Mint on night | 18.93:1 | Dark hero |
| Chartreuse on night | 17.85:1 | Dark accents |
| White on teal | 5.55:1 | Teal bands |
| Mint on teal | 5.22:1 | Teal bands |
| Chartreuse on teal | 4.92:1 | Headlines and labels |
| Teal on mint | 5.22:1 | Links |

**Do not use for text:** chartreuse on white (1.13:1) or mint (1.06:1), aqua on mint (1.31:1), mint on aqua (1.31:1, as on the card's "Icy Aqua" swatch), teal on shadow (2.61:1).

### **1.4 Reference colors and their replacements**

| Reference color | Replace with |
| ----- | ----- |
| Limes: \#C6F616 SportHead, \#E2FF33 PurePass, \#D6FE01 Zentro, Padel's green | \#E4FF1A |
| Padel court blue \#2C64A3 | \#127475 |
| Dark greens and blacks \#061109, \#02020C, \#000000 | \#06070B or \#272838 |
| Off-white \#FCFCFB | \#E4FFE6 or \#FFFFFF |

---

## **2\. Typography**

The faces below are visual matches, not identified fonts.

| Role | Font | Style |
| ----- | ----- | ----- |
| Display | **Anton** (fallback: Oswald, Impact) | 400, uppercase for heroes, line height 0.95 |
| Body and UI | **Manrope** (fallback: system sans) | 400, 500, 700 |
| Eyebrow (optional) | Manrope | 700, uppercase, \+0.08em |

| Token | Desktop | Mobile | Line height |
| ----- | ----- | ----- | ----- |
| display | 112px | 56px | 0.95 |
| h1 | 72px | 44px | 1.0 |
| h2 | 48px | 34px | 1.05 |
| h3 | 28px | 24px | 1.15 |
| body-lg | 18px | 17px | 1.55 |
| body | 16px | 16px | 1.6 |
| small | 13px | 13px | 1.4 |

Keep body lines to 45 to 75 characters. Carry hierarchy with size and face, not many weights. The references often set tiny grey text over photos; keep body copy at 16px and at full opacity.

---

## **3\. Layout**

* **Container:** 1200px, 12 columns, 24px gutters. Side margins are 48px on desktop and 20px on mobile.  
* **Spacing:** 4, 8, 12, 16, 24, 32, 48, 64, 96, 128px.  
* **Section padding:** 96 to 128px desktop, 64px mobile.

**Page sequence**

1. Nav: logo left, 4 to 5 links, one button right  
2. Hero: full-bleed photo, display headline, one support line, one primary button  
3. Proof strip or three-card row (member count, quote, feature)  
4. Feature split: offset image collage with text and tabs  
5. Collections or classes: card row with round arrow controls  
6. Community: scattered avatars and short quotes  
7. Signup band in teal  
8. Footer: chartreuse block with a giant wordmark

On mobile, stack columns, turn card rows into horizontal scroll, and collapse the nav into a menu.

---

## **4\. Shape and depth**

| Token | Value | Use |
| ----- | ----- | ----- |
| radius-sm | 8px | Inputs, chips |
| radius-md | 16px | Cards, images |
| radius-lg | 24px | Hero panels, feature blocks |
| radius-pill | 999px | Buttons, nav tags |

* Stay mostly flat. Separate surfaces with color, not shadows.  
* Floating cards over photos: rgb(39 40 56 / 0.55) with backdrop-filter: blur(16px).  
* Hairlines: rgb(39 40 56 / 0.12) on light, rgb(228 255 230 / 0.16) on dark. Padel Club's thin court-line grid is a good optional texture.

---

## **5\. Components**

| Component | Spec |
| ----- | ----- |
| Primary button | Chartreuse pill, shadow text 700, 48px tall, optional round arrow badge in shadow with chartreuse icon |
| Secondary button | On dark: translucent pill with mint text. On light: 1px shadow outline |
| Nav | Transparent or glass over the hero, 72px tall |
| Stat card | White, radius 16px, avatar stack, large number, one line |
| Feature card | Chartreuse fill, shadow text, arrow button at top right |
| Quote card | Glass or shadow fill, previous and next circles |
| Tabs | Text labels on a hairline, active one with a 2px teal line |
| Email signup | White pill input with chartreuse button, on a teal band |
| Focus state | 3px outline, 2px offset: teal on light, chartreuse on dark and teal |

---

## **6\. Imagery and icons**

* Show people mid-motion, shot close or from above, with room for type.  
* Grade dark heroes toward night. Add a gradient scrim behind all text on photos.  
* Product close-ups sit in 16px rounded frames and may overlap.  
* One graphic device per page: a giant wordmark, a marquee strip or oversized type overlapping the subject.  
* Icons: simple 1.5 to 2px strokes, often inside circles.

---

## **7\. Motion (proposed; none is visible in stills)**

* Hover and press: 160ms ease-out on color and transform.  
* Section reveal: 400ms fade with 16px rise, once.  
* Marquee: slow and linear, pausable.  
* Respect prefers-reduced-motion.

---

## **8\. Voice**

* Short, confident headlines of 3 to 8 words: "Where your game starts."  
* Specific buttons: "Become a member", "Try for free", not "Submit".  
* Back claims with numbers: members, lessons, price.

---

## **9\. Tokens**

```css
:root {
  --color-chartreuse: #E4FF1A;
  --color-teal: #127475;
  --color-shadow: #272838;
  --color-aqua: #B1E4E3;
  --color-mint: #E4FFE6;
  --color-night: #06070B;
  --color-white: #FFFFFF;

  --bg: var(--color-mint);
  --surface: var(--color-white);
  --surface-soft: var(--color-aqua);
  --text: var(--color-shadow);
  --link: var(--color-teal);
  --action: var(--color-chartreuse);
  --on-action: var(--color-shadow);
  --focus: var(--color-teal);
  --border: rgb(39 40 56 / 0.12);

  --font-display: "Anton", "Oswald", Impact, sans-serif;
  --font-body: "Manrope", system-ui, sans-serif;

  --radius-sm: 8px;
  --radius-md: 16px;
  --radius-lg: 24px;
  --radius-pill: 999px;

  --container: 1200px;
  --ease-ui: 160ms ease-out;
}

[data-theme="dark"] {
  --bg: var(--color-night);
  --surface: var(--color-shadow);
  --surface-soft: var(--color-shadow);
  --text: var(--color-mint);
  --link: var(--color-aqua);
  --focus: var(--color-chartreuse);
  --border: rgb(228 255 230 / 0.16);
}
```

---

## **Appendix: reference analysis**

|  | SportHead | PurePass | Zentro | Padel Club |
| ----- | ----- | ----- | ----- | ----- |
| Type | Condensed bold display, geometric body | Rounded geometric sans, tight tracking | Heavy wordmark, condensed headings | Condensed heavy uppercase |
| Color | Off-white, dark green, lime, court blue | Dark greys, white, lime | Lime, black, white | Court blue, navy, white, green |
| Layout | Modular sections, offset collage | Hero with three bottom cards | Poster hero, marquee, split sections | Centered hero on a line grid |
| Imagery | Rackets and courts | Dim gym photo | Collage, black and white cutouts | Overhead action shot |
| Shape | Rounded cards, pill buttons | Large radii, glass nav | Rounded cards, pills | Pills, hairlines |
| Take from it | Section flow, footer | Card trio, glass surfaces | Color blocking, wordmark, FAQ | Hero composition, type over subject |

**Limits:** the screenshots are small, partly cropped presentation mockups. Hover states, mobile layouts and real CSS values could not be observed. Brand names, photos and copy in the references belong to their owners; use your own.

### **Project Goal**

Develop a premium, modern, and responsive pickleball tournament management platform designed to centralize and streamline tournament operations, player management, match scheduling, umpire assignments, live scoring, and tournament results.

The platform must support multiple pickleball tournaments under one centralized system. Each tournament should have its own dedicated operational environment, accessible through its assigned subdomain, while sharing the same underlying application, database, authentication system, and administrative infrastructure.

The system must allow authorized administrators to manage tournament configurations, player records, categories, divisions, age brackets, lineups, brackets, courts, schedules, and tournament operations without requiring a separate application for every event.

Tournament operations must be connected in real time. Match schedules, court assignments, player calls, umpire activities, live scores, score verification, standings, and match results should remain synchronized across the administration dashboard, umpire interfaces, player views, and public tournament displays.

The platform must also maintain a scalable database architecture that accounts for future modules, including online player registration, payment processing, receipt verification, and additional tournament management capabilities, without requiring major restructuring of the existing foundation.

### **Tournament Platform Structure**

The platform must follow a centralized tournament management structure.

**A. Centralized Tournament Portal**

This serves as the public entry point of the platform and provides access to the available tournaments.

It should include:

* Public landing page listing available tournaments.  
* Tournament directory.  
* Tournament names and event information.  
* Tournament dates and venues.  
* Tournament status and relevant announcements.  
* Links directing users to their respective tournament subdomains.

The public portal should allow visitors to identify and access the tournament they want to view.

**B. Individual Tournament Websites and Operational Environments**

Each tournament must have its own dedicated subdomain and operational environment.

Examples:

```
tournament-a.example.com
tournament-b.example.com
tournament-c.example.com
```

Each tournament must maintain its own:

* Tournament information and settings.  
* Categories, divisions, and age brackets.  
* Player records and doubles pairings.  
* Lineups, pools, and brackets.  
* Match records and schedules.  
* Court assignments.  
* Umpire assignments.  
* Live scoring and match verification.  
* Standings and match history.  
* Winners and tournament results.

Each tournament should operate independently from the user's perspective while remaining connected to the centralized platform infrastructure.

Authorized administrators must be able to manage tournament-specific operations without accessing information from tournaments outside their assigned permissions.

**Important:** Creating a new tournament should not require developing or deploying an entirely separate application. The platform must support configurable tournament subdomains while using the same underlying application and centralized database.

### **User Roles and Access Management**

The platform must support different user roles with clearly defined permissions to ensure that tournament operations are properly managed.

The following user roles must be supported:

**A. Super Admin (Developer)**

The Super Admin has platform-wide access and must be able to:

* Create and manage all tournaments.  
* Access tournament-wide configurations and records.  
* Manage tournament administrators and user permissions.  
* Configure tournament settings and operational modules.  
* Monitor tournament activities.  
* Access centralized system records and administrative logs.

**B. Tournament Handler**

The Tournament Handler manages the operational activities of an assigned tournament.

Responsibilities include:

* Managing tournament operations.  
* Monitoring player check-ins.  
* Managing court availability.  
* Calling players for their assigned matches.  
* Monitoring match progress.  
* Coordinating with umpires.  
* Adjusting match schedules when necessary.  
* Monitoring tournament standings and results.

The Tournament Handler must only access the tournament assigned to them.

**C. Umpire**

Umpires must have access to their assigned tournament through a personal access link.

They should be able to:

* View available courts and queued matches.  
* Select the court they are assigned to.  
* Access the scoring interface.  
* Record match scores in real time.  
* End matches and release courts.  
* Submit match results for player verification.

The system must record the umpire assigned to each match and maintain a history of score changes.

**D. Player**

Players must be able to access relevant tournament information without requiring administrative access.

They should be able to:

* View their match schedules.  
* View court assignments.  
* Receive match calls.  
* View live match scores.  
* Check tournament standings.  
* View their match history.  
* Verify and sign final match scores.  
* Submit score disputes when necessary.

### **Tournament Configuration and Management**

Each tournament must have its own configurable settings and operational requirements.

Authorized administrators must be able to:

* Create, edit, publish, activate, deactivate, and archive tournaments.  
* Configure tournament information and subdomains.  
* Set tournament dates and operating hours.  
* Configure the number of available courts.  
* Set estimated match durations.  
* Configure categories, divisions, and age brackets.  
* Define player eligibility requirements.  
* Configure scoring rules for each category.  
* Set pool sizes and qualification requirements.  
* Configure player waiting-time limits.  
* Set court transfer and player rest intervals.  
* Configure awarding schedules.

The default scoring format should support side-out scoring to 11 points, with a win-by-2 requirement. Scoring formats must remain configurable.

### **Player Records and Tournament Entry Management**

The platform must provide centralized player record management, including the ability to import existing players and doubles pairs through Excel templates.

The system should support:

* Downloadable Excel import templates.  
* Player and doubles pair imports.  
* Import previews and validation.  
* Duplicate player detection.  
* Missing information detection.  
* Invalid category identification.  
* Administrative correction before importing.  
* Import summaries and history.  
* Player record editing.  
* Category, division, and age bracket reassignment.  
* Doubles partner replacement.

Changes to player entries must automatically flag affected lineups, brackets, and schedules for administrative review.

The database must also support future online registration for singles and doubles, configurable registration forms, registration approval, and payment processing.

### **Lineup, Pool, and Bracket Management**

The system must provide an automated lineup and bracket generation module for organizing approved tournament entries.

Administrators must be able to generate lineups based on:

* Category.  
* Division.  
* Age bracket.  
* Maximum entries.  
* Configured pool size.  
* Qualification requirements.

The system must automatically organize entries into appropriate pools based on the actual number of participants.

For example, if a category allows a maximum of eight pairs but only five pairs are registered, the system should generate one pool instead of unnecessarily creating two.

The competition structure must support:

* Round-robin matches within each pool.  
* Semifinal matches.  
* Gold medal match.  
* Bronze medal match.  
* Configurable qualification rules.

The proposed default qualification rules are:

* Single pool: Top four entries advance to the semifinals.  
* Two pools: Top two entries from each pool advance to the semifinals.

Administrators must be able to manually rearrange pools and matchups and verify the final lineups before they are confirmed.

### **Match Scheduling and Court Management**

The platform must include an automated match scheduling system that generates an estimated tournament schedule while maximizing court utilization and preventing player scheduling conflicts.

The scheduling system must consider:

* Available courts.  
* Tournament operating hours.  
* Estimated match duration.  
* Player and pair availability.  
* Players participating in multiple categories.  
* Maximum waiting time between matches.  
* Court transfer time.  
* Rest intervals.  
* Semifinal and medal match schedules.  
* Awarding schedules.

The system must prevent a player or pair from being scheduled in two simultaneous matches, including when the player participates in multiple categories.

The proposed default maximum waiting time between matches is 20 minutes. Administrators may override this requirement, but every longer waiting period must be flagged and recorded.

A calendar-based scheduling interface must allow administrators to:

* View matches by court and time.  
* Identify categories and divisions through color coding.  
* Move matches through drag-and-drop.  
* Edit match details.  
* Detect scheduling conflicts.  
* Review rule violations.  
* Verify schedules before publishing.  
* Print the complete tournament schedule.

Players must be able to view published schedules using filters such as category, division, age bracket, court, and player name.

### **Umpire Management and Live Scoring**

The platform must provide a dedicated umpire management and scoring interface to support real-time match operations.

Administrators must be able to register umpires and assign personal access links.

The system must display umpire availability, including:

* Available.  
* Assigned or busy.  
* On break.  
* Off duty.

Umpires must be able to view available courts and queued matches before selecting a court for their assignment.

The scoring interface must support:

* Real-time score synchronization.  
* Match and game tracking.  
* Score corrections.  
* Score event history.  
* Match completion.  
* Player score verification.  
* Player signatures.  
* Score dispute submission.  
* Head Umpire review and resolution.

A match may be ended before both players or teams complete their score verification so the court can be released. However, its result must remain marked as Pending Signature until the required players verify the final score.

The umpire must only release the court once the players have left. This action signals the Tournament Handler that the next match can be called.

### **Match Control and Live Tournament Display**

The platform must include a centralized match control interface and a public-facing live tournament board.

The live board should display:

* All active tournament courts.  
* Ongoing matches.  
* Live scores.  
* Current match statuses.  
* Upcoming matches.  
* Player calls.

Tournament Handlers must be able to call players for their scheduled matches. These calls must appear on the live board and on the players' devices.

Match statuses must include:

* Upcoming.  
* Called.  
* In Progress.  
* Completed.  
* Delayed.  
* Cancelled.

The estimated schedule must adjust automatically when matches finish earlier or later than expected.

Tournament Handlers must also be able to move matches to another court or time when necessary.

### **Player Check-in, Standings, and Match History**

The system must provide a QR-based check-in process at the tournament registration booth.

Players imported into the tournament must be able to confirm their identity during check-in.

The check-in process must:

* Record player attendance.  
* Identify the tournament and player.  
* Record the check-in date and time.  
* Support QR and manual check-in.  
* Provide access to the live tournament standings.

The platform must maintain live standings for each category, division, age bracket, and pool.

Standings must be calculated using recorded match results rather than manually edited records.

The proposed default tiebreaker order is:

1. Number of wins.  
2. Head-to-head results.  
3. Point difference.  
4. Total points scored.

The system must also maintain match history for individual players and doubles pairs, including opponents, match scores, and match times.

### **Winners and Tournament Results**

The platform must provide a dedicated winners display for completed tournament events.

It must recognize and display:

* Gold medal winners.  
* Silver medal winners.  
* Bronze medal winners.

Winners must be organized according to their corresponding category, division, and age bracket.

Award records must be associated with the appropriate tournament event and preserve the confirmation information.

### **Administration Dashboard and System Security**

The platform must provide a centralized administration dashboard for monitoring and managing tournament activities.

The dashboard should display relevant operational information, including:

* Player check-ins.  
* Ongoing matches.  
* Court availability.  
* Tournament progress.  
* Match statuses.  
* Pending score verifications.  
* Player disputes.  
* Recent administrative activities.

All system interfaces must remain synchronized through real-time updates.

The platform must implement secure authentication, role-based permissions, and database-level access restrictions.

Important administrative actions, score changes, schedule modifications, and verification activities must be recorded in activity logs.

### **Future Development and Scalability**

The platform must be developed with a database and application architecture that supports future tournament modules without requiring major restructuring.

The initial architecture must account for the following future capabilities:

**A. Online Player Registration**

* Online singles registration.  
* Online doubles registration.  
* Configurable registration forms.  
* Configurable registration periods.  
* Registration approval and rejection.  
* Registration status notifications.  
* Registration record exports.

**B. Payment and Discount Management**

* Tournament-specific payment methods.  
* Payment QR code display.  
* Payment receipt uploads.  
* Payment verification.  
* Shared payment allocation across multiple registrations.  
* Payment statuses: Pending Verification, Verified, Rejected, and Refunded.  
* Automatic discounts.  
* Promotional codes.  
* Multi-category registration discounts.  
* Historical fee and discount records.

**C. Advanced Tournament Management**

The architecture must also accommodate future competition formats, team competitions, player rankings across tournaments, additional organizers, and expanded reporting capabilities.

These future modules should integrate with the existing tournament, player, entry, match, and results structures.

### **Technical and Database Architecture**

The platform must use a centralized PostgreSQL database through Supabase.

The database must follow these principles:

* **One source of truth:** Each record should be maintained in one authoritative location. Standings and dashboards must be calculated from match results.  
* **Tournament isolation:** Every tournament-specific record must be associated with its corresponding tournament ID.  
* **Historical record preservation:** Scores, approvals, schedule changes, and administrative actions must retain their history.  
* **Configuration over code:** Tournament rules, pool sizes, waiting-time limits, scoring formats, and awarding schedules must be configurable.  
* **Normalized operational data:** Live tournament operations must use properly structured relational tables.  
* **Separate analytics:** Reporting and historical analysis must be supported through a separate analytics warehouse when needed.

The database must support secure relationships, foreign keys, unique constraints, appropriate indexes, transactional operations, and row-level security.

Sensitive player information, payment receipts, signatures, and import files must be protected through appropriate access policies and private storage.

The architecture must also account for real-time synchronization, weak network connectivity at tournament venues, database backups, recovery procedures, and future system expansion.

### **Technology Stack**

Use the following technology stack:

**Frontend**

* React  
* TypeScript  
* Vite

**Backend and Database**

* Supabase  
* PostgreSQL  
* Supabase Authentication  
* Supabase Storage  
* Supabase Realtime  
* Supabase Edge Functions when necessary

**Hosting**

\- Vercel

The application must be developed as a React and Vite client-side application, with Supabase serving as the backend infrastructure.

The project must be hosting-ready, use environment variables for Supabase credentials, and produce a deployable static build through npm run build.

### **Overall Platform Objective**

The main objective is to develop one centralized and scalable pickleball tournament management platform that connects tournament administration, player records, lineup generation, match scheduling, court management, umpire operations, live scoring, score verification, standings, and tournament results.

Each tournament must have its own operational environment while sharing the same underlying infrastructure. All authorized users must be able to access the information and functions relevant to their assigned roles, with tournament activities synchronized in real time.

The platform must establish a reliable foundation for managing both current and future tournament operations, allowing additional features to be introduced without rebuilding the core system.

