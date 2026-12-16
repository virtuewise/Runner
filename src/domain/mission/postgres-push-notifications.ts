import type {
  PushDelivery,
  PushDeliveryStore,
  PushDeviceRegistration,
  PushDeviceView,
  PushDisableReason,
  PushPlatform,
  PushReceiptRef,
} from "./push-notifications.ts";
import { maxPushDevicesPerUser } from "./push-notifications.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; readonly rowCount: number | null; }
interface PgClient { query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>; release(): void; }
export interface PushPgPool { connect(): Promise<PgClient>; }

const iso = (value: Date | string): string => value instanceof Date ? value.toISOString() : new Date(value).toISOString();

interface DeliveryRow {
  id: string; lease_token: string; attempts: number; device_id: string; expo_push_token: string;
  route: string; title: string; body: string; event_type: string;
}

export function createPostgresPushDeviceStore(pool: PushPgPool) {
  return {
    /** Reassigns a token that moved to another account, refreshes the device and trims old devices. */
    async register(input: { readonly userId: string; readonly registration: PushDeviceRegistration; readonly now: string }): Promise<PushDeviceView> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          "delete from public.runner_push_devices where expo_push_token=$1 and not (user_id=$2 and device_id=$3)",
          [input.registration.token, input.userId, input.registration.deviceId],
        );
        const upserted = await client.query<{
          device_id: string; platform: PushPlatform; enabled: boolean; disabled_reason: PushDisableReason | null;
          created_at: Date | string; last_seen_at: Date | string;
        }>(`insert into public.runner_push_devices
          (user_id,device_id,expo_push_token,platform,enabled,disabled_reason,created_at,updated_at,last_seen_at)
          values($1,$2,$3,$4,true,null,$5,$5,$5)
          on conflict (user_id,device_id) do update set expo_push_token=excluded.expo_push_token,
            platform=excluded.platform,enabled=true,disabled_reason=null,updated_at=excluded.updated_at,last_seen_at=excluded.last_seen_at
          returning device_id,platform,enabled,disabled_reason,created_at,last_seen_at`,
          [input.userId, input.registration.deviceId, input.registration.token, input.registration.platform, input.now]);
        await client.query(`delete from public.runner_push_devices where user_id=$1 and id not in (
          select id from public.runner_push_devices where user_id=$1 order by last_seen_at desc, created_at desc limit $2)`,
          [input.userId, maxPushDevicesPerUser()]);
        await client.query("commit");
        const row = upserted.rows[0];
        if (!row) throw new Error("PUSH_DEVICE_REGISTER_FAILED");
        return { deviceId: row.device_id, platform: row.platform, enabled: row.enabled,
          disabledReason: row.disabled_reason, createdAt: iso(row.created_at), lastSeenAt: iso(row.last_seen_at) };
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    },

    async revoke(input: { readonly userId: string; readonly deviceId: string; readonly now: string }): Promise<boolean> {
      const client = await pool.connect();
      try {
        const result = await client.query(
          `update public.runner_push_devices set enabled=false,disabled_reason='user_revoked',updated_at=$3
           where user_id=$1 and device_id=$2 returning id`,
          [input.userId, input.deviceId, input.now],
        );
        if ((result.rowCount ?? 0) > 0) {
          await client.query(`delete from public.push_notification_deliveries where device_id in (
            select id from public.runner_push_devices where user_id=$1 and device_id=$2) and status='pending'`,
            [input.userId, input.deviceId]);
        }
        return (result.rowCount ?? 0) > 0;
      } finally {
        client.release();
      }
    },

    async list(userId: string): Promise<readonly PushDeviceView[]> {
      const client = await pool.connect();
      try {
        const result = await client.query<{
          device_id: string; platform: PushPlatform; enabled: boolean; disabled_reason: PushDisableReason | null;
          created_at: Date | string; last_seen_at: Date | string;
        }>(`select device_id,platform,enabled,disabled_reason,created_at,last_seen_at
          from public.runner_push_devices where user_id=$1 order by last_seen_at desc limit 20`, [userId]);
        return result.rows.map(row => ({ deviceId: row.device_id, platform: row.platform, enabled: row.enabled,
          disabledReason: row.disabled_reason, createdAt: iso(row.created_at), lastSeenAt: iso(row.last_seen_at) }));
      } finally {
        client.release();
      }
    },
  };
}

function deliveryFromRow(row: DeliveryRow): PushDelivery {
  return { id: row.id, leaseToken: row.lease_token, attempts: Number(row.attempts), deviceRowId: row.device_id,
    expoPushToken: row.expo_push_token, route: row.route, title: row.title, body: row.body, eventType: row.event_type };
}

export function createPostgresPushDeliveryStore(pool: PushPgPool): PushDeliveryStore {
  const acknowledge = async (sql: string, values: unknown[]): Promise<boolean> => {
    const client = await pool.connect();
    try {
      const result = await client.query(sql, values);
      return (result.rowCount ?? 0) === 1;
    } finally {
      client.release();
    }
  };

  return {
    async claimDue(input) {
      const client = await pool.connect();
      try {
        const result = await client.query<DeliveryRow>(`with due as (
            select delivery.id from public.push_notification_deliveries delivery
            join public.runner_push_devices device on device.id=delivery.device_id and device.enabled
            where delivery.status='pending' and delivery.available_at <= $1::timestamptz
              and (delivery.lease_until is null or delivery.lease_until < $1::timestamptz)
            order by delivery.available_at, delivery.created_at
            limit $2 for update of delivery skip locked
          )
          update public.push_notification_deliveries delivery
          set lease_until=$1::timestamptz + make_interval(secs => $3), lease_token=gen_random_uuid(), attempts=delivery.attempts+1
          from due, public.runner_push_devices device
          where delivery.id=due.id and device.id=delivery.device_id
          returning delivery.id,delivery.lease_token,delivery.attempts,delivery.device_id,device.expo_push_token,
            delivery.route,delivery.title,delivery.body,delivery.event_type`,
          [input.now, input.limit, input.leaseSeconds]);
        return result.rows.map(deliveryFromRow);
      } finally {
        client.release();
      }
    },

    markSent(input) {
      return acknowledge(`update public.push_notification_deliveries
        set status='sent',sent_at=$3,receipt_id=$4,lease_until=null,lease_token=null,last_error=null
        where id=$1 and lease_token=$2 and status='pending'`, [input.id, input.leaseToken, input.sentAt, input.receiptId]);
    },
    scheduleRetry(input) {
      return acknowledge(`update public.push_notification_deliveries
        set available_at=$3,lease_until=null,lease_token=null,last_error=$4
        where id=$1 and lease_token=$2 and status='pending'`,
      [input.id, input.leaseToken, input.availableAt, input.errorCode]);
    },
    fail(input) {
      return acknowledge(`update public.push_notification_deliveries
        set status='failed',lease_until=null,lease_token=null,last_error=$3,sent_at=coalesce(sent_at,$4)
        where id=$1 and lease_token=$2 and status='pending'`,
      [input.id, input.leaseToken, input.errorCode, input.failedAt]);
    },
    async disableDevice(input) {
      await acknowledge(`update public.runner_push_devices set enabled=false,disabled_reason=$2,updated_at=$3 where id=$1`,
        [input.deviceRowId, input.reason, input.at]);
    },
    async claimReceipts(input): Promise<readonly PushReceiptRef[]> {
      const client = await pool.connect();
      try {
        const result = await client.query<{ id: string; receipt_id: string }>(`with due as (
            select id from public.push_notification_deliveries
            where status='sent' and receipt_checked_at is null and receipt_id is not null
              and receipt_attempts < $3
              and sent_at <= $1::timestamptz - make_interval(secs => $4)
            order by sent_at limit $2 for update skip locked
          )
          update public.push_notification_deliveries delivery
          set receipt_attempts=delivery.receipt_attempts+1
          from due where delivery.id=due.id
          returning delivery.id,delivery.receipt_id`, [input.now, input.limit, input.maxAttempts, input.delaySeconds]);
        return result.rows.map(row => ({ id: row.id, receiptId: row.receipt_id }));
      } finally {
        client.release();
      }
    },
    async recordReceipt(input) {
      await acknowledge(`update public.push_notification_deliveries
        set receipt_checked_at=$2, last_error=case when $3='ok' then null else $3 end
        where id=$1 and status='sent'`, [input.id, input.checkedAt, input.outcome]);
      if (input.outcome === "device_not_registered") {
        await acknowledge(`update public.runner_push_devices set enabled=false,disabled_reason='device_not_registered',updated_at=$2
          where id=(select device_id from public.push_notification_deliveries where id=$1)`, [input.id, input.checkedAt]);
      }
    },
  };
}
