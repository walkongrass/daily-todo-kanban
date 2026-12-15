/** Maximum depth walked below a task when resolving its descendant blocks. */
const MAX_TREE_DEPTH = 32;

function quoteSql(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

function quoteSqlList(values: string[]): string {
    return values.map(quoteSql).join(",");
}

/**
 * Shared SQL prefix that maps every block belonging to the given task blocks
 * to its owning task (`task_id`).
 *
 * SiYuan 3.9's SQL index gives a heading block ownership (`blocks.parent_id`)
 * of the sibling blocks that follow it until the next heading. A description
 * or progress block appended after a heading therefore has the heading id as
 * `parent_id`, not the task id, so filtering directly on `parent_id = taskId`
 * misses everything below the heading. Walking the `parent_id` tree down from
 * the tasks themselves reaches every descendant, and `task_id` records which
 * task each row came from. Callers must still add their own `LIMIT`.
 */
export function taskTreeCte(taskIds: string[]): string {
    return (
        `WITH RECURSIVE sub(task_id, block_id, depth) AS (` +
        `SELECT id, id, 0 FROM blocks WHERE id IN (${quoteSqlList(taskIds)}) ` +
        `UNION ALL ` +
        `SELECT sub.task_id, b.id, sub.depth + 1 ` +
        `FROM blocks b JOIN sub ON b.parent_id = sub.block_id ` +
        `WHERE sub.depth < ${MAX_TREE_DEPTH}` +
        `) `
    );
}
