interface SubtaskDef {
  title: string;
  description?: string;
  required_capabilities?: string[];
  dependencies?: string[];
}

export async function decomposeWithProvider(task: any): Promise<SubtaskDef[]> {
  const providerType = process.env.AI_PROVIDER || 'opencode';
  const model = process.env.AI_MODEL || 'deepseek-chat';

  if (providerType === 'opencode') {
    return decomposeViaOpenCodeSDK(task, model);
  }
  if (providerType === 'openai') {
    return decomposeViaOpenAI(task, model);
  }

  return fallbackDecompose(task);
}

async function decomposeViaOpenCodeSDK(task: any, model: string): Promise<SubtaskDef[]> {
  const prompt = `You are a task decomposition expert. Break the following task into subtasks that can be executed independently or in sequence by specialized AI agents.

Task title: ${task.title}
Task description: ${task.description || '(no description)'}

For each subtask, provide:
- title: A clear, actionable title
- description: What needs to be done
- required_capabilities: Array of skills needed (e.g., ["typescript"], ["rust"], ["testing"])
- dependencies: Array of subtask titles that must be completed first (use empty array if none)

Return ONLY a JSON array of subtask objects, nothing else. Example:
[{"title":"Design the API schema","description":"Define the REST endpoints and data models","required_capabilities":["typescript","backend"],"dependencies":[]}]`;

  try {
    const response = await fetch('http://localhost:3737/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You are a precise task decomposition assistant. Output only valid JSON.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) throw new Error(`API returned ${response.status}`);

    const data: any = await response.json();
    const content = data.choices?.[0]?.message?.content || '[]';
    const cleaned = content.replace(/```(?:json)?\s*/g, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return fallbackDecompose(task);
  }
}

async function decomposeViaOpenAI(task: any, model: string): Promise<SubtaskDef[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return fallbackDecompose(task);

  const prompt = `Break this task into subtasks. Return JSON array only.

Task: ${task.title}
${task.description ? `Description: ${task.description}` : ''}`;

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You output valid JSON arrays of subtask objects with title, description, required_capabilities, dependencies.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) throw new Error(`OpenAI returned ${response.status}`);

    const data: any = await response.json();
    const content = data.choices?.[0]?.message?.content || '[]';
    const cleaned = content.replace(/```(?:json)?\s*/g, '').trim();
    return JSON.parse(cleaned);
  } catch {
    return fallbackDecompose(task);
  }
}

function fallbackDecompose(task: any): SubtaskDef[] {
  const lines = (task.description || task.title)
    .split(/[.!\n]+/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 20);

  if (lines.length < 2) return [];

  return lines.slice(0, 5).map((line: string, i: number, arr: string[]) => ({
    title: line,
    description: `Subtask of "${task.title}"`,
    required_capabilities: [],
    dependencies: i > 0 ? [arr[0]] : [],
  }));
}
