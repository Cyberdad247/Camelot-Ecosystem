// SPDX-License-Identifier: MIT

import { OperatorConsole } from '../../components/operator_console';

const DEFAULT_TASK = 'task_01J';

/** Opens the task named in `?task=`. The id becomes part of an API path, so
 * anything but a plain id is ignored. */
export default async function OperatorConsolePage({
  searchParams,
}: { searchParams: Promise<{ task?: string | string[] }> }) {
  const { task } = await searchParams;
  const isPlainId = typeof task === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(task);
  return <OperatorConsole taskId={isPlainId ? task : DEFAULT_TASK} />;
}
