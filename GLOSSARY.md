# Overlord Board

The board shows a user's coding agents as fleets and helps them decide which one to turn to next.

## Language

### Fleets

**Fleet**
One Herdr tab: its **leads** and the **workers** they started.
_Avoid_: Tab, session, project

**Lead**
An agent the user talks to directly in a **fleet**'s tab.
_Avoid_: Orchestrator, main agent

**Worker**
An agent or program that a **lead** started; its answers are for the lead, not the user.
_Avoid_: Subagent, child

**Priority**
A **fleet**'s place in the user's own order, which is the tab order; 1 is the highest.
_Avoid_: Rank, importance

**Urgent**
A mark that puts a **fleet** first on **Needs you**. A question, new answer, wake reminder, prompt or error from it can interrupt **focus mode**. The mark keeps its **priority** among other urgent fleets.

**Status**
One line saying where a whole **fleet** stands now, including what it waits for.
_Avoid_: State (that is one agent's: working, done, blocked)

### What needs the user

**Needs you**
The list of **fleets** with a question, new answer, prompt or error, a reminder after a **snooze**, or **nothing running**. A new answer can appear even when the fleet can keep working on its own.
_Avoid_: Inbox, notifications

**Progress-only answer**
An answer with nothing in it for the user to decide, use or read. **Hide progress updates** hides the answer from **Needs you**. The **fleet** can appear as **Nothing running** when its work stops.
_Avoid_: Needless answer, noise

**Got it**
The user has read an answer. It doesn't say they are finished with the **fleet**, which stays on **Needs you** if it has **nothing running**.
_Avoid_: Done, dismiss

**Nothing running**
What the board says of a **fleet** when no agent works in it and nothing of its own, such as a build or a scheduled job, will start it again. It then needs the user. Waiting for a person or for another fleet counts as nothing running.
_Avoid_: Idle fleet (idle is one agent's state)

### Setting a fleet aside

**Snooze**
Set a **fleet** aside until a time, or until the user wakes it. It never closes the fleet: its agents stay open.
_Avoid_: Pause, mute

**Suspend**
End a **fleet**'s agents and what they started, and keep its conversations, to reopen at a time or when the user resumes it. The user asks the Robot Overlord for it.
_Avoid_: Close (that ends the fleet with no time to come back), snooze

**Wake**
The end of a **snooze**, at its time or by the user's hand, or of a suspension at its time. The **fleet** is then on **Needs you**.
_Avoid_: Unsnooze

### Focus mode

**Focus mode**
The page that shows one **card** at a time and moves to the next when the user has decided about it.

**Card**
An entry shown in **focus mode**, such as a lead's question or a **fleet** with **nothing running**. A fleet can have more than one card when more than one lead needs the user.

**Round**
One pass of **focus mode** through **Needs you** in priority order, with urgent fleets first. Once all remaining cards have been skipped, **Go round again** starts a fresh pass. Leaving for any other page also resets the round. A reload keeps the skips.
_Avoid_: Queue

**Skip**
Pass over a **card** for the rest of this **round**, or until the agent has something new. Dealing with another card can also bring back a skipped **urgent** card.
_Avoid_: Snooze (that takes it out of the round)

**Stay**
Keep **focus mode** on one agent after Got it or a reply. Urgent cards can interrupt and then return to that agent. The pin survives a reload and clears when the user unpins, skips the card, snoozes or closes the fleet, or leaves **focus mode**.
_Avoid_: Pin (that is the button's picture)
