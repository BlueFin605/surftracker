// Moves a table's crew and membership records to their own keys (see src/move-crew-records.ts).
//   npx tsx backend/scripts/move-crew-records.ts --table <name>           lists what would move; writes nothing
//   npx tsx backend/scripts/move-crew-records.ts --table <name> --apply   moves them
// Uses the AWS credentials and region of the shell.
import { parseArgs } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { createDynamoDb, type Item } from '../src/db';
import { moveCrewRecords } from '../src/move-crew-records';

const { values } = parseArgs({ options: { table: { type: 'string' }, apply: { type: 'boolean', default: false } } });
if (!values.table) throw new Error('Give the table: --table <name>');

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const found: Item[] = [];
let start: Record<string, unknown> | undefined;
do {
  const page = await client.send(
    new ScanCommand({
      TableName: values.table,
      FilterExpression: 'sk = :crew',
      ExpressionAttributeValues: { ':crew': 'CREW' },
      ExclusiveStartKey: start,
      ConsistentRead: true,
    }),
  );
  found.push(...((page.Items ?? []) as Item[]));
  start = page.LastEvaluatedKey;
} while (start);

const { moved, skipped } = await moveCrewRecords(createDynamoDb(values.table, client), found, { apply: values.apply });
for (const { from, to } of moved) console.log(`${values.apply ? 'moved' : 'would move'}  ${from}  ->  ${to}`);
for (const { from, to, why } of skipped) console.log(`NOT moved  ${from}  ->  ${to}: ${why}`);
console.log(`${moved.length} ${values.apply ? 'moved' : 'to move'}, ${skipped.length} not moved.${values.apply ? '' : ' Nothing was written. Add --apply to move them.'}`);
if (skipped.length > 0) process.exitCode = 1;
