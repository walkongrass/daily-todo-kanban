import {
    appendBlock,
    deleteBlock,
    getBlockAttrs,
    getBlockDOM,
    getChildBlocks,
    moveBlock,
    setBlockAttrs,
    sql,
    updateBlockDom,
    updateBlockMarkdown,
    type ChildBlock
} from "@/api";
import { t } from "@/i18n";
import { nowStamp } from "@/model/dates";
import { escapeBlockMarkdown } from "@/model/markdown";
import type { Priority } from "@/model/tasks";
import type { ActionItem, MeetingEvent, MeetingStatus } from "@/model/calendar/types";

export const CALENDAR_SECTION_ATTR = "custom-calendar-section";

const SECTION_ATTR = CALENDAR_SECTION_ATTR;
const ACCOUNT_ATTR = "custom-calendar-account";
const CALENDAR_ATTR = "custom-calendar-calendar";
const UID_ATTR = "custom-calendar-uid";
const RECURRENCE_ATTR = "custom-calendar-recurrence";
const HREF_ATTR = "custom-calendar-href";
const DATE_ATTR = "custom-calendar-date";
const START_ATTR = "custom-calendar-start";
const END_ATTR = "custom-calendar-end";
const TITLE_ATTR = "custom-calendar-title";
const LOCATION_ATTR = "custom-calendar-location";
const ATTENDEES_ATTR = "custom-calendar-attendees";
const STATUS_ATTR = "custom-calendar-status";
const RRULE_ATTR = "custom-calendar-rrule";
const ALL_DAY_ATTR = "custom-calendar-allday";
const RESCHEDULE_ATTR = "custom-calendar-reschedule-pending";
const TITLE_BLOCK_ATTR = "custom-calendar-title-block";
const ACTION_ATTR = "custom-calendar-action";
const TODO_ATTR = "custom-todo";
const MEETING_LINK_ATTR = "custom-todo-meeting";

const CONTAINER_TYPES = new Set(["b", "l", "i", "s", "callout"]);
const TASK_ITEM_RE = /^\s*[-*+]\s+\[(.)\]\s*/;
const ITEM_RE = /^\s*[-*+]\s+/;

/** One meeting read back from a daily note. */
export interface StoredMeeting {
    blockId: string;
    docId: string;
    titleBlockId: string | null;
    event: MeetingEvent;
    hasConclusion: boolean;
    reschedulePending: boolean;
    actionItems: ActionItem[];
}

function statusOf(value: unknown): MeetingStatus {
    return value === "tentative" || value === "cancelled" || value === "removed"
        ? value
        : "confirmed";
}

function parseAttendees(raw: string | undefined): string[] {
    if (raw === undefined || raw === "") {
        return [];
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((value): value is string => typeof value === "string")
            : [];
    } catch {
        return [];
    }
}

/** Every attribute written for one meeting callout. */
export function meetingAttrs(event: MeetingEvent): Record<string, string> {
    return {
        [ACCOUNT_ATTR]: event.accountId,
        [CALENDAR_ATTR]: event.calendarHref,
        [UID_ATTR]: event.uid,
        [RECURRENCE_ATTR]: event.recurrenceId,
        [HREF_ATTR]: event.href,
        [DATE_ATTR]: event.date,
        [START_ATTR]: event.start,
        [END_ATTR]: event.end,
        [TITLE_ATTR]: event.title,
        [LOCATION_ATTR]: event.location,
        [ATTENDEES_ATTR]: JSON.stringify(event.attendees),
        [STATUS_ATTR]: event.status,
        [RRULE_ATTR]: event.rrule,
        [ALL_DAY_ATTR]: event.allDay ? "1" : "0"
    };
}

/** Reads a meeting from block attributes; null when it is not a meeting. */
export function parseMeetingAttrs(
    blockId: string,
    docId: string,
    attrs: Record<string, string>
): MeetingEvent | null {
    const accountId = attrs[ACCOUNT_ATTR] ?? "";
    const uid = attrs[UID_ATTR] ?? "";
    if (accountId === "" || uid === "") {
        return null;
    }
    const start = attrs[START_ATTR] ?? "";
    const end = attrs[END_ATTR] ?? "";
    return {
        accountId,
        calendarHref: attrs[CALENDAR_ATTR] ?? "",
        uid,
        recurrenceId: attrs[RECURRENCE_ATTR] ?? "",
        href: attrs[HREF_ATTR] ?? "",
        date: attrs[DATE_ATTR] || start.slice(0, 10),
        start,
        end,
        allDay: attrs[ALL_DAY_ATTR] === "1",
        title: attrs[TITLE_ATTR] ?? "",
        location: attrs[LOCATION_ATTR] ?? "",
        attendees: parseAttendees(attrs[ATTENDEES_ATTR]),
        status: statusOf(attrs[STATUS_ATTR]),
        rrule: attrs[RRULE_ATTR] ?? ""
    };
}

/** Readable callout title: `HH:mm–HH:mm title`, `全天 title`, with a fallback. */
export function calloutTitle(event: MeetingEvent): string {
    const title = event.title.trim() === "" ? t("meetingUntitled", "（无标题会议）") : event.title;
    if (event.allDay) {
        return `全天 ${title}`;
    }
    return `${event.start.slice(11)}–${event.end.slice(11)} ${title}`;
}

/** Inserts ascending by start: after the last meeting starting no later. */
export function insertionPreviousId(
    existing: StoredMeeting[],
    event: MeetingEvent,
    sectionId: string
): string {
    let previous = sectionId;
    const sorted = [...existing].sort((a, b) => a.event.start.localeCompare(b.event.start));
    for (const meeting of sorted) {
        if (meeting.event.start <= event.start) {
            previous = meeting.blockId;
        } else {
            break;
        }
    }
    return previous;
}

/** Finds or creates the document-level managed meeting heading. */
export async function ensureMeetingSection(docId: string): Promise<string> {
    for (const child of await getChildBlocks(docId)) {
        if (child.type !== "h") {
            continue;
        }
        const attrs = await getBlockAttrs(child.id);
        if (attrs[SECTION_ATTR] === "1") {
            return child.id;
        }
    }
    const sectionId = await appendBlock(docId, `## ${t("calendarSectionTitle", "会议")}`);
    await setBlockAttrs(sectionId, { [SECTION_ATTR]: "1" });
    return sectionId;
}

/** Sets the calendar icon on a callout without touching its children. */
async function setCalloutIcon(blockId: string): Promise<void> {
    const dom = await getBlockDOM(blockId);
    if (dom === "") {
        return;
    }
    const parsed = new DOMParser().parseFromString(dom, "text/html");
    const root = parsed.body.firstElementChild;
    const icon = root?.querySelector(".callout-icon");
    if (!root || !icon) {
        return;
    }
    if (icon.textContent !== "📅") {
        icon.textContent = "📅";
        await updateBlockDom(blockId, root.outerHTML);
    }
}

/** Creates a meeting callout at its chronological position. */
export async function insertMeeting(docId: string, event: MeetingEvent): Promise<string> {
    const sectionId = await ensureMeetingSection(docId);
    const existing = await listMeetingBlocks(docId);
    const previousId = insertionPreviousId(existing, event, sectionId);
    const calloutId = await appendBlock(
        docId,
        `> [!NOTE]\n> ${calloutTitle(event)}`,
        previousId
    );
    // Attributes go first: a failure after the metadata write leaves a callout
    // the next sync can find and adopt, never an invisible orphan that a later
    // sync would duplicate. If the metadata write itself fails, remove the
    // fresh callout so no unattributed block is left behind.
    try {
        await setBlockAttrs(calloutId, meetingAttrs(event));
    } catch (error) {
        try {
            await deleteBlock(calloutId);
        } catch {
            // Keep the original failure; the orphan is still better than a
            // misleading cleanup error.
        }
        throw error;
    }
    await setCalloutIcon(calloutId);
    // Mark the generated title paragraph: sync may update only this block and
    // must never mistake a user paragraph for the title.
    const title = (await getChildBlocks(calloutId)).find((child) => child.type === "p");
    if (title !== undefined) {
        await setBlockAttrs(title.id, { [TITLE_BLOCK_ATTR]: "1" });
    }
    return calloutId;
}

function itemText(markdown: string | undefined): string {
    const line = (markdown ?? "").split("\n")[0] ?? "";
    const task = TASK_ITEM_RE.exec(line);
    if (task !== null) {
        return line.replace(TASK_ITEM_RE, "").trim();
    }
    const item = ITEM_RE.exec(line);
    if (item !== null) {
        return line.replace(ITEM_RE, "").trim();
    }
    return line.trim();
}

function isDone(markdown: string | undefined): boolean {
    const match = TASK_ITEM_RE.exec((markdown ?? "").split("\n")[0] ?? "");
    return match !== null && match[1] !== " ";
}

function isTask(attrs: Record<string, string>): boolean {
    return attrs[TODO_ATTR] === "1";
}

async function collectActionItems(calloutId: string): Promise<ActionItem[]> {
    const items: ActionItem[] = [];
    const visited = new Set<string>();
    const visit = async (parentId: string): Promise<void> => {
        if (visited.has(parentId)) {
            return;
        }
        visited.add(parentId);
        for (const child of await getChildBlocks(parentId)) {
            const attrs = await getBlockAttrs(child.id);
            const isPlainAction = attrs[ACTION_ATTR] === "1";
            const isLinkedTask =
                isTask(attrs) && (attrs[MEETING_LINK_ATTR] ?? "") === calloutId;
            if (isPlainAction || isLinkedTask) {
                items.push({
                    id: child.id,
                    text: itemText(child.markdown),
                    taskId: isLinkedTask ? child.id : null,
                    done: isDone(child.markdown)
                });
                continue;
            }
            // Only real container blocks own children. SiYuan's
            // getChildBlocks(heading) returns the following siblings, so
            // recursing into a heading would walk the rest of the callout
            // and duplicate or misattribute action items.
            if (CONTAINER_TYPES.has(child.type)) {
                await visit(child.id);
            }
        }
    };
    await visit(calloutId);
    return items;
}

async function subtreeHasAction(
    parentId: string,
    visited: Set<string> = new Set<string>()
): Promise<boolean> {
    if (visited.has(parentId)) {
        return false;
    }
    visited.add(parentId);
    for (const child of await getChildBlocks(parentId)) {
        const attrs = await getBlockAttrs(child.id);
        if (attrs[ACTION_ATTR] === "1" || isTask(attrs)) {
            return true;
        }
        // Leaf blocks (paragraphs, headings, code, images) cannot contain
        // action items; recursing into a heading would visit its following
        // siblings and hide the heading from the conclusion area.
        if (CONTAINER_TYPES.has(child.type) && (await subtreeHasAction(child.id, visited))) {
            return true;
        }
    }
    return false;
}

async function subtreeHasConclusion(
    parentId: string,
    titleId: string | null,
    visited: Set<string> = new Set<string>()
): Promise<boolean> {
    if (visited.has(parentId)) {
        return false;
    }
    visited.add(parentId);
    for (const child of await getChildBlocks(parentId)) {
        if (child.id === titleId) {
            continue;
        }
        const attrs = await getBlockAttrs(child.id);
        if (attrs[ACTION_ATTR] === "1" || isTask(attrs)) {
            continue;
        }
        if (CONTAINER_TYPES.has(child.type)) {
            if (await subtreeHasConclusion(child.id, null, visited)) {
                return true;
            }
            continue;
        }
        if ((child.markdown ?? "").trim() !== "") {
            return true;
        }
    }
    return false;
}

/** The marked title paragraph among a callout's direct children, if any. */
async function findTitleBlockId(children: ChildBlock[]): Promise<string | null> {
    for (const child of children) {
        if (child.type !== "p") {
            continue;
        }
        const childAttrs = await getBlockAttrs(child.id);
        if (childAttrs[TITLE_BLOCK_ATTR] === "1") {
            return child.id;
        }
    }
    return null;
}

async function readCallout(
    blockId: string,
    docId: string,
    attrs: Record<string, string>,
    event: MeetingEvent
): Promise<StoredMeeting> {
    const titleId = await findTitleBlockId(await getChildBlocks(blockId));
    return {
        blockId,
        docId,
        titleBlockId: titleId,
        event,
        hasConclusion: await subtreeHasConclusion(blockId, titleId),
        reschedulePending: attrs[RESCHEDULE_ATTR] === "1",
        actionItems: await collectActionItems(blockId)
    };
}

/**
 * Whether a meeting callout already has a conclusion, using the same rule as
 * the detail reader: the marked title block, action items and tasks are
 * never conclusions. The history panel reads only this for its current page.
 */
export async function readMeetingHasConclusion(blockId: string): Promise<boolean> {
    const titleId = await findTitleBlockId(await getChildBlocks(blockId));
    return subtreeHasConclusion(blockId, titleId);
}

/**
 * Every meeting callout under the document, including callouts nested in
 * lists/quotes (recursive `getChildBlocks`, not the lagging SQL index).
 */
export async function listMeetingBlocks(docId: string): Promise<StoredMeeting[]> {
    const meetings: StoredMeeting[] = [];
    const visited = new Set<string>();
    const seenCallouts = new Set<string>();
    const walk = async (parentId: string): Promise<void> => {
        if (visited.has(parentId)) {
            return;
        }
        visited.add(parentId);
        for (const child of await getChildBlocks(parentId)) {
            if (child.type === "callout") {
                if (seenCallouts.has(child.id)) {
                    continue;
                }
                const attrs = await getBlockAttrs(child.id);
                const event = parseMeetingAttrs(child.id, docId, attrs);
                if (event !== null) {
                    seenCallouts.add(child.id);
                    meetings.push(await readCallout(child.id, docId, attrs, event));
                    continue;
                }
            }
            if (CONTAINER_TYPES.has(child.type)) {
                await walk(child.id);
            }
        }
    };
    await walk(docId);
    meetings.sort((left, right) => left.event.start.localeCompare(right.event.start));
    return meetings;
}

/**
 * Updates metadata and the callout title only; children (conclusions,
 * action items, user text) are never touched. Returns whether anything was
 * written.
 */
export async function updateMeetingMeta(
    meeting: StoredMeeting,
    event: MeetingEvent
): Promise<boolean> {
    const current = await getBlockAttrs(meeting.blockId);
    const desired = meetingAttrs(event);
    const changed: Record<string, string> = {};
    for (const [key, value] of Object.entries(desired)) {
        if ((current[key] ?? "") !== value) {
            changed[key] = value;
        }
    }
    let wrote = false;
    if (Object.keys(changed).length > 0) {
        await setBlockAttrs(meeting.blockId, changed);
        wrote = true;
    }
    const desiredTitle = calloutTitle(event);
    const children = await getChildBlocks(meeting.blockId);
    // Only the marked title block may be rewritten; a user paragraph must
    // never be mistaken for the title after the title was deleted/moved.
    const titleBlock =
        meeting.titleBlockId === null
            ? null
            : children.find((child) => child.id === meeting.titleBlockId) ?? null;
    if (titleBlock !== null && (titleBlock.markdown ?? "").trim() !== desiredTitle) {
        await updateBlockMarkdown(titleBlock.id, desiredTitle);
        wrote = true;
    }
    return wrote;
}

export async function setMeetingStatus(
    blockId: string,
    status: MeetingStatus
): Promise<void> {
    await setBlockAttrs(blockId, { [STATUS_ATTR]: status });
}

/** Flags a meeting whose cross-day move failed so the UI can show 「已改期」. */
export async function setReschedulePending(
    blockId: string,
    pending: boolean
): Promise<void> {
    await setBlockAttrs(blockId, {
        [RESCHEDULE_ATTR]: pending ? "1" : null
    });
}

/**
 * Moves a meeting callout (with its conclusions and action items) into the
 * target day's managed section, positioned by start time. Returns false and
 * leaves the original block untouched on any failure.
 */
export async function relocateMeeting(
    meeting: StoredMeeting,
    targetDocId: string,
    positionEvent: MeetingEvent = meeting.event
): Promise<boolean> {
    try {
        const sectionId = await ensureMeetingSection(targetDocId);
        const existing = await listMeetingBlocks(targetDocId);
        const previousId = insertionPreviousId(existing, positionEvent, sectionId);
        await moveBlock(meeting.blockId, targetDocId, previousId);
        return true;
    } catch {
        return false;
    }
}


/** Lists the action items (plain and converted) under a meeting callout. */
export async function listActionItems(calloutId: string): Promise<ActionItem[]> {
    return collectActionItems(calloutId);
}

/** Adds one plain action item (not a task) under the meeting callout. */
export async function addActionItem(calloutId: string, text: string): Promise<string> {
    const title = text.trim();
    if (title === "") {
        throw new Error("action item text is empty");
    }
    const listId = await appendBlock(calloutId, `- ${escapeBlockMarkdown(title)}`);
    const children = await getChildBlocks(listId);
    const item = children.find((child) => child.type === "i");
    if (!item) {
        throw new Error("action item block not found");
    }
    await setBlockAttrs(item.id, { [ACTION_ATTR]: "1" });
    return item.id;
}

/**
 * The conclusion area per spec v3: every direct child except the callout
 * title, action items, tasks, and lists that only carry actions/tasks.
 */
async function conclusionBlocks(calloutId: string): Promise<{ id: string; markdown: string }[]> {
    const children = await getChildBlocks(calloutId);
    const titleBlock = children.find((child) => child.type === "p");
    const blocks: { id: string; markdown: string }[] = [];
    for (const child of children) {
        if (child.id === titleBlock?.id) {
            continue;
        }
        const attrs = await getBlockAttrs(child.id);
        if (attrs[ACTION_ATTR] === "1" || isTask(attrs)) {
            continue;
        }
        if (CONTAINER_TYPES.has(child.type) && (await subtreeHasAction(child.id))) {
            continue;
        }
        blocks.push({ id: child.id, markdown: child.markdown ?? "" });
    }
    return blocks;
}

/** Markdown of the current conclusion area (used to prefill the drawer). */
export async function readConclusionArea(calloutId: string): Promise<string> {
    const blocks = await conclusionBlocks(calloutId);
    return blocks
        .map((block) => block.markdown.trim())
        .filter((markdown) => markdown !== "")
        .join("\n\n");
}

/**
 * Replaces the whole conclusion area with `markdown`, preserving the title,
 * action items and tasks. The whole payload goes to the kernel in one
 * `appendBlock` right after the title, so the kernel splits it into blocks
 * natively (fenced code blocks containing blank lines stay intact). Every
 * block that was not there before the append is tagged with the internal
 * marker; title, action items and tasks are never touched. Rebuilding
 * changes conclusion block ids (spec v3 §9-7).
 */
export async function saveConclusion(calloutId: string, markdown: string): Promise<void> {
    const blocks = await conclusionBlocks(calloutId);
    for (const block of blocks) {
        await deleteBlock(block.id);
    }
    const payload = markdown.trim();
    if (payload === "") {
        return;
    }
    const before = await getChildBlocks(calloutId);
    const beforeIds = new Set(before.map((child) => child.id));
    const titleId = before.find((child) => child.type === "p")?.id;
    await appendBlock(calloutId, payload, titleId);
    const after = await getChildBlocks(calloutId);
    for (const child of after) {
        if (!beforeIds.has(child.id)) {
            await setBlockAttrs(child.id, { "custom-calendar-conclusion": "1" });
        }
    }
}

/**
 * Converts one plain action item into a normal task in place.
 *
 * The block id and its children survive (verified on SiYuan 3.9.0); the
 * start date is the meeting's date so the task loader's start invariant
 * holds on the next load. The plain action marker is cleared and the task
 * links back to its meeting.
 */
export async function convertActionItem(
    calloutId: string,
    itemId: string,
    text: string,
    meetingDate: string,
    priority: Priority
): Promise<string> {
    const attrs = await getBlockAttrs(itemId);
    if (attrs[TODO_ATTR] === "1") {
        throw new Error("action item is already a task");
    }
    const title = text.trim();
    if (title === "") {
        throw new Error("action item text is empty");
    }
    await updateBlockMarkdown(itemId, `- [ ] ${escapeBlockMarkdown(title)}`);
    await setBlockAttrs(itemId, {
        [TODO_ATTR]: "1",
        "custom-todo-start": meetingDate,
        "custom-todo-status": "todo",
        "custom-todo-priority": priority,
        "custom-todo-progress": "0",
        "custom-todo-created": nowStamp(),
        [MEETING_LINK_ATTR]: calloutId,
        [ACTION_ATTR]: null
    });
    return itemId;
}

/** Title and date of the meeting a task came from, for the backlink. */
export async function getMeetingSummary(
    blockId: string
): Promise<{ title: string; date: string } | null> {
    const meeting = await readMeetingDetail(blockId);
    if (meeting === null) {
        return null;
    }
    return {
        title:
            meeting.event.title.trim() === ""
                ? t("meetingUntitled", "（无标题会议）")
                : meeting.event.title,
        date: meeting.event.date
    };
}

/** Reloads one meeting by block id; null when the block is gone. */
export async function readMeetingDetail(blockId: string): Promise<StoredMeeting | null> {
    const rows = await sql<{ root_id: string }>(
        `SELECT root_id FROM blocks WHERE id='${blockId}' LIMIT 1`
    );
    const docId = rows[0]?.root_id;
    if (!docId) {
        return null;
    }
    const meetings = await listMeetingBlocks(docId);
    return meetings.find((meeting) => meeting.blockId === blockId) ?? null;
}
