import { logger } from "../utils/logger.js";

export interface AsanaTask {
  gid: string;
  name: string;
  permalinkUrl: string;
}

export interface AsanaClient {
  createTask(params: {
    name: string;
    notes: string;
    projectGid: string;
    sectionGid?: string;
    assigneeGid?: string;
    dueOn?: string;
  }): Promise<AsanaTask>;

  createSubtask(
    parentGid: string,
    params: {
      name: string;
      notes: string;
      assigneeGid?: string;
    }
  ): Promise<AsanaTask>;
}

export class MockAsanaClient implements AsanaClient {
  private taskCounter = 0;
  public createdTasks: Array<{ type: "task" | "subtask"; params: any }> = [];

  async createTask(params: {
    name: string;
    notes: string;
    projectGid: string;
    sectionGid?: string;
    assigneeGid?: string;
    dueOn?: string;
  }): Promise<AsanaTask> {
    this.taskCounter++;
    const gid = `mock-task-${this.taskCounter}`;
    const task = {
      gid,
      name: params.name,
      permalinkUrl: `https://app.asana.com/0/0/${gid}`,
    };

    this.createdTasks.push({ type: "task", params: { ...params, gid } });

    logger.info(
      { gid, name: params.name, project: params.projectGid },
      `[MockAsana] Created parent task: ${params.name}`
    );

    return task;
  }

  async createSubtask(
    parentGid: string,
    params: {
      name: string;
      notes: string;
      assigneeGid?: string;
    }
  ): Promise<AsanaTask> {
    this.taskCounter++;
    const gid = `mock-subtask-${this.taskCounter}`;
    const task = {
      gid,
      name: params.name,
      permalinkUrl: `https://app.asana.com/0/0/${gid}`,
    };

    this.createdTasks.push({
      type: "subtask",
      params: { ...params, parentGid, gid },
    });

    logger.info(
      { gid, parentGid, name: params.name },
      `[MockAsana] Created subtask: ${params.name}`
    );

    return task;
  }
}

export class RealAsanaClient implements AsanaClient {
  private pat: string;

  constructor(pat: string) {
    this.pat = pat;
  }

  private async asanaFetch(path: string, body: any) {
    const res = await fetch(`https://app.asana.com/api/1.0${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.pat}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: body }),
    });
    if (!res.ok) {
      throw new Error(`Asana API error ${res.status}: ${await res.text()}`);
    }
    const json = await res.json();
    return json.data;
  }

  async createTask(params: {
    name: string;
    notes: string;
    projectGid: string;
    sectionGid?: string;
    assigneeGid?: string;
    dueOn?: string;
  }): Promise<AsanaTask> {
    const body: any = {
      name: params.name,
      html_notes: `<body>${params.notes}</body>`,
      projects: [params.projectGid],
    };
    if (params.assigneeGid) body.assignee = params.assigneeGid;
    if (params.dueOn) body.due_on = params.dueOn;
    if (params.sectionGid) body.memberships = [{ project: params.projectGid, section: params.sectionGid }];

    const data = await this.asanaFetch("/tasks", body);
    return {
      gid: data.gid,
      name: data.name,
      permalinkUrl: data.permalink_url,
    };
  }

  async createSubtask(
    parentGid: string,
    params: {
      name: string;
      notes: string;
      assigneeGid?: string;
    }
  ): Promise<AsanaTask> {
    const body: any = {
      name: params.name,
      html_notes: `<body>${params.notes}</body>`,
    };
    if (params.assigneeGid) body.assignee = params.assigneeGid;

    const data = await this.asanaFetch(`/tasks/${parentGid}/subtasks`, body);
    return {
      gid: data.gid,
      name: data.name,
      permalinkUrl: data.permalink_url,
    };
  }
}

export function createAsanaClient(): AsanaClient {
  const pat = process.env.ASANA_PAT;
  if (pat) {
    logger.info("[Asana] Using real Asana client");
    return new RealAsanaClient(pat);
  }
  logger.info(
    "[Asana] Using mock Asana client (set ASANA_PAT for real API)"
  );
  return new MockAsanaClient();
}
