// Creates the local DynamoDB table (same keys and expiry as the CDK table) in LocalStack. Safe to run again.
// Env: AWS_ENDPOINT_URL (default http://localhost:4587), TABLE_NAME (default surftracker-local-data).
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient, UpdateTimeToLiveCommand } from '@aws-sdk/client-dynamodb';

const endpoint = process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4587';
const TableName = process.env.TABLE_NAME ?? 'surftracker-local-data';

// This script must never reach a real account, whatever credentials the shell holds.
if (!['localhost', '127.0.0.1'].includes(new URL(endpoint).hostname)) {
  throw new Error(`init-local only works against a local endpoint, not ${endpoint}`);
}

const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });

async function tableExists() {
  try {
    await client.send(new DescribeTableCommand({ TableName }));
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'ResourceNotFoundException') return false;
    throw err;
  }
}

if (await tableExists()) {
  console.log(`table ${TableName} exists`);
} else {
  await client.send(
    new CreateTableCommand({
      TableName,
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'sk', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    }),
  );
  await client.send(new UpdateTimeToLiveCommand({ TableName, TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true } }));
  console.log(`table ${TableName} created`);
}
