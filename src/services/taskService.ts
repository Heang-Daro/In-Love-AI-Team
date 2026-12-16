import { randomUUID } from 'node:crypto';
import { pool } from '../db/database.js';
import type { SupportedLang } from './languageDetector.js';

export type TaskStatus = 'PROPOSED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
export type TaskMemberStatus = 'PROPOSED' | 'ACCEPTED' | 'DECLINED' | 'DONE';

export interface AiTaskMember {
  taskId: string;
  userId: string;
  userName: string | null;
  status: TaskMemberStatus;
  updatedAt: Date;
}

export interface AiTask {
  id: string;
  conversationId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: AiTaskMember[];
}

const memoryTasks = new Map<string, AiTask>();

export async function createTask(params: {
  conversationId: string;
  title: string;
  description?: string | null;
  createdBy?: string | null;
  proposedMemberId?: string | null;
  proposedMemberName?: string | null;
}): Promise<AiTask> {
  const id = randomUUID();
  const title = params.title.trim().slice(0, 180) || 'Untitled Task';
  const description = params.description?.trim() || null;
  const now = new Date();

  const members: AiTaskMember[] = [];
  if (params.proposedMemberId) {
    members.push({
      taskId: id,
      userId: params.proposedMemberId,
      userName: params.proposedMemberName || null,
      status: 'PROPOSED',
      updatedAt: now,
    });
  }

  if (!pool) {
    const task: AiTask = {
      id,
      conversationId: params.conversationId,
      title,
      description,
      status: 'PROPOSED',
      createdBy: params.createdBy || null,
      createdAt: now,
      updatedAt: now,
      members,
    };
    memoryTasks.set(id, task);
    return task;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO ai_tasks (id, conversation_id, title, description, status, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'PROPOSED', $5, NOW(), NOW())`,
      [id, params.conversationId, title, description, params.createdBy || null],
    );
    if (params.proposedMemberId) {
      await client.query(
        `INSERT INTO ai_task_members (task_id, user_id, user_name, status, updated_at)
         VALUES ($1, $2, $3, 'PROPOSED', NOW())
         ON CONFLICT (task_id, user_id) DO NOTHING`,
        [id, params.proposedMemberId, params.proposedMemberName || null],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  return {
    id,
    conversationId: params.conversationId,
    title,
    description,
    status: 'PROPOSED',
    createdBy: params.createdBy || null,
    createdAt: now,
    updatedAt: now,
    members,
  };
}

export async function listTasks(conversationId: string, limit = 15): Promise<AiTask[]> {
  if (!pool) {
    return Array.from(memoryTasks.values())
      .filter((t) => t.conversationId === conversationId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  const taskResult = await pool.query<{
    id: string;
    conversation_id: string;
    title: string;
    description: string | null;
    status: TaskStatus;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, conversation_id, title, description, status, created_by, created_at, updated_at
     FROM ai_tasks
     WHERE conversation_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [conversationId, limit],
  );

  if (taskResult.rows.length === 0) return [];

  const taskIds = taskResult.rows.map((r) => r.id);
  const memberResult = await pool.query<{
    task_id: string;
    user_id: string;
    user_name: string | null;
    status: TaskMemberStatus;
    updated_at: Date;
  }>(
    `SELECT task_id, user_id, user_name, status, updated_at
     FROM ai_task_members
     WHERE task_id = ANY($1::uuid[])`,
    [taskIds],
  );

  const memberMap = new Map<string, AiTaskMember[]>();
  for (const m of memberResult.rows) {
    const list = memberMap.get(m.task_id) || [];
    list.push({
      taskId: m.task_id,
      userId: m.user_id,
      userName: m.user_name,
      status: m.status,
      updatedAt: m.updated_at,
    });
    memberMap.set(m.task_id, list);
  }

  return taskResult.rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    title: r.title,
    description: r.description,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    members: memberMap.get(r.id) || [],
  }));
}

export async function updateTaskMemberStatus(params: {
  taskId: string;
  userId: string;
  userName?: string | null;
  memberStatus: TaskMemberStatus;
}): Promise<AiTask | null> {
  if (!pool) {
    const task = memoryTasks.get(params.taskId);
    if (!task) return null;
    const now = new Date();
    const existing = task.members.find((m) => m.userId === params.userId);
    if (existing) {
      existing.status = params.memberStatus;
      existing.userName = params.userName || existing.userName;
      existing.updatedAt = now;
    } else {
      task.members.push({
        taskId: params.taskId,
        userId: params.userId,
        userName: params.userName || null,
        status: params.memberStatus,
        updatedAt: now,
      });
    }
    if (params.memberStatus === 'ACCEPTED' && task.status === 'PROPOSED') {
      task.status = 'IN_PROGRESS';
    } else if (params.memberStatus === 'DONE') {
      task.status = 'DONE';
    }
    task.updatedAt = now;
    return task;
  }

  const taskCheck = await pool.query<{ id: string; conversation_id: string; title: string; description: string | null; status: TaskStatus; created_by: string | null; created_at: Date; updated_at: Date }>(
    `SELECT id, conversation_id, title, description, status, created_by, created_at, updated_at
     FROM ai_tasks WHERE id = $1 LIMIT 1`,
    [params.taskId],
  );
  if (taskCheck.rows.length === 0) return null;

  await pool.query(
    `INSERT INTO ai_task_members (task_id, user_id, user_name, status, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (task_id, user_id)
     DO UPDATE SET status = EXCLUDED.status,
                   user_name = COALESCE(EXCLUDED.user_name, ai_task_members.user_name),
                   updated_at = NOW()`,
    [params.taskId, params.userId, params.userName || null, params.memberStatus],
  );

  if (params.memberStatus === 'ACCEPTED' && taskCheck.rows[0].status === 'PROPOSED') {
    await pool.query(`UPDATE ai_tasks SET status = 'IN_PROGRESS', updated_at = NOW() WHERE id = $1`, [params.taskId]);
  } else if (params.memberStatus === 'DONE') {
    await pool.query(`UPDATE ai_tasks SET status = 'DONE', updated_at = NOW() WHERE id = $1`, [params.taskId]);
  }

  const tasks = await listTasks(taskCheck.rows[0].conversation_id, 50);
  return tasks.find((t) => t.id === params.taskId) || null;
}

export async function markTaskDone(taskId: string, userId: string, userName?: string | null): Promise<AiTask | null> {
  return updateTaskMemberStatus({
    taskId,
    userId,
    userName,
    memberStatus: 'DONE',
  });
}

export function formatTaskList(tasks: AiTask[], lang: SupportedLang): string {
  if (tasks.length === 0) {
    return lang === 'km'
      ? 'មិនទាន់មានការងារ (Tasks) ក្នុងការសន្ទនានេះទេ។ គ្រាន់តែប្រាប់ខ្ញុំថា "បង្កើតការងារ..." ដើម្បីបន្ថែមការងារថ្មី!'
      : 'No tasks in this conversation yet. Just tell me "Create a task..." to propose a new one!';
  }

  const statusEmoji: Record<TaskStatus, string> = {
    PROPOSED: '🟡',
    IN_PROGRESS: '🔵',
    DONE: '✅',
    CANCELLED: '⚪',
  };

  const lines = tasks.map((t, index) => {
    const membersText =
      t.members.length > 0
        ? t.members
            .map((m) => `${m.userName || m.userId.slice(0, 8)} (${m.status})`)
            .join(', ')
        : lang === 'km'
          ? 'មិនទាន់មានអ្នកទទួល'
          : 'Unassigned';
    return `${index + 1}. ${statusEmoji[t.status]} **${t.title}** — [${t.status}]\n   👥 ${membersText}`;
  });

  const header = lang === 'km' ? '📋 **បញ្ជីការងារ (Tasks):**\n' : '📋 **Task List:**\n';
  return `${header}${lines.join('\n')}`;
}
