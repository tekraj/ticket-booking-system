import { redisClient } from "./redis-client";
export * from "./hold-schemas";
import {
  HoldStatus,
  ResourceReservationStatus,
  ResourceSynchronizationStatus,
  TicketStatus,
} from "@dhoomdhaam/types";

export * from "./hold-keys";

export type CacheScriptResult = string | number | null | Buffer | CacheScriptResult[];

export type CacheProvider = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiresOn?: number): Promise<void>;
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  delete(key: string): Promise<number>;
  getMany(keys: string[]): Promise<(string | null)[]>;
  executeScript(script: string, keys: string[], args: string[]): Promise<CacheScriptResult>;
  getSortedSetItemsByScore(key: string, min: number, max: number, limit: number): Promise<string[]>;
  removeSortedSetItem(key: string, member: string): Promise<number>;
  getKeysByPattern(pattern: string): Promise<string[]>;
  pushValues(key: string, values: string[]): Promise<number>;
  getListValues(key: string): Promise<string[]>;
  getListLength(key: string): Promise<number>;
};

export type ResourceReservationInput = {
  recordKey: string;
  expiryKey: string;
  idempotencyKey: string;
  activeHoldKey: string;
  resourceKeys: string[];
  reservationId: string;
  recordValue: string;
  expiresAtMs: number;
  recordRetentionMs: number;
  resourceTtlMs: number;
};

export type ResourceReservationResult =
  | { status: typeof ResourceReservationStatus.Conflict }
  | { status: typeof ResourceReservationStatus.ActiveHoldExists; reservationId: string }
  | {
      status: typeof ResourceReservationStatus.Reserved | typeof ResourceReservationStatus.Existing;
      reservationId: string;
    };

export type ResourceSynchronizationInput = {
  recordKey: string;
  expiryKey: string;
  revisionKey: string;
  activeHoldKey: string;
  resourceKeyPrefix: string;
  resourceKeys: string[];
  resourceIds: string[];
  reservationId: string;
  recordValue: string;
  expiresAtMs: number;
  revision: number;
  recordRetentionMs: number;
  resourceTtlMs: number;
};

export type ResourceSynchronizationResult = {
  status: ResourceSynchronizationStatus;
  addedResourceIds: string[];
  removedResourceIds: string[];
};

export type FinalizeReservationInput = {
  recordKey: string;
  expiryKey: string;
  activeHoldKey?: string;
  resourceKeys: string[];
  resourceIds: string[];
  reservationId: string;
  status: HoldStatus;
  recordValue: string;
  recordRetentionMs: number;
};

const releaseLockScript = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const incrementWindowScript = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[1]))
end
return current
`;

const resourceReservationScript = `
local existing = redis.call("GET", KEYS[3])
if existing then
  return {2, existing}
end
local activeHold = redis.call("GET", KEYS[4])
if activeHold and activeHold ~= ARGV[2] then
  return {3, activeHold}
end
for i = 5, #KEYS do
  if redis.call("EXISTS", KEYS[i]) == 1 then
    return {0, ""}
  end
end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[4])
redis.call("SET", KEYS[3], ARGV[2], "PX", ARGV[4])
redis.call("SET", KEYS[4], ARGV[2], "PX", ARGV[5])
redis.call("ZADD", KEYS[2], ARGV[3], ARGV[2])
for i = 5, #KEYS do
  redis.call("SET", KEYS[i], ARGV[2], "PX", ARGV[5])
end
return {1, ARGV[2]}
`;

const reservationFinalizationScript = `
local existing = redis.call("GET", KEYS[1])
if not existing then
  return {}
end
local existingRecord = cjson.decode(existing)
if existingRecord.id ~= ARGV[1] or existingRecord.status ~= "${HoldStatus.Held}" then
  return {}
end
local changed = {}
for i = 4, #KEYS do
  local resourceId = ARGV[i + 1]
  if ARGV[2] == "${HoldStatus.Sold}" then
    redis.call("SET", KEYS[i], "${TicketStatus.Sold}")
    table.insert(changed, resourceId)
  else
    local owner = redis.call("GET", KEYS[i])
    if owner == ARGV[1] then
      redis.call("DEL", KEYS[i])
      table.insert(changed, resourceId)
    elseif not owner then
      table.insert(changed, resourceId)
    end
  end
end
if redis.call("GET", KEYS[3]) == ARGV[1] then
  redis.call("DEL", KEYS[3])
end
redis.call("SET", KEYS[1], ARGV[3], "PX", ARGV[4])
redis.call("ZREM", KEYS[2], ARGV[1])
return changed
`;

const resourceSynchronizationScript = `
local function encodeResourceIds(ids)
  if #ids == 0 then
    return "[]"
  end
  return cjson.encode(ids)
end

local incomingRevision = tonumber(ARGV[6])
local storedRevision = tonumber(redis.call("GET", KEYS[3]) or "-1")
if incomingRevision <= storedRevision then
  return {"${ResourceSynchronizationStatus.Stale}", "[]", "[]"}
end
redis.call("SET", KEYS[3], tostring(incomingRevision), "PX", ARGV[5])

local existing = redis.call("GET", KEYS[1])
if existing then
  local existingRecord = cjson.decode(existing)
  if existingRecord.id ~= ARGV[2] or existingRecord.status ~= "${HoldStatus.Held}" then
    return {"${ResourceSynchronizationStatus.Conflict}", "[]", "[]"}
  end
elseif #KEYS > 4 then
  return {"${ResourceSynchronizationStatus.Conflict}", "[]", "[]"}
end

local activeHold = redis.call("GET", KEYS[4])
if activeHold and activeHold ~= ARGV[2] then
  return {"${ResourceSynchronizationStatus.Conflict}", "[]", "[]"}
end

local desiredIds = {}
for i = 8, #ARGV do
  desiredIds[ARGV[i]] = true
end
for i = 5, #KEYS do
  local owner = redis.call("GET", KEYS[i])
  if owner and owner ~= ARGV[2] then
    return {"${ResourceSynchronizationStatus.Conflict}", "[]", "[]"}
  end
end

local removed = {}
if existing then
  local existingRecord = cjson.decode(existing)
  for _, resourceId in ipairs(existingRecord.ticketIds) do
    if not desiredIds[resourceId] then
      local resourceKey = ARGV[4] .. resourceId
      if redis.call("GET", resourceKey) == ARGV[2] then
        redis.call("DEL", resourceKey)
        table.insert(removed, resourceId)
      end
    end
  end
end

local added = {}
for i = 5, #KEYS do
  local resourceId = ARGV[i + 3]
  if redis.call("GET", KEYS[i]) ~= ARGV[2] then
    redis.call("SET", KEYS[i], ARGV[2], "PX", ARGV[7])
    table.insert(added, resourceId)
  end
end

if ARGV[1] == "" then
  redis.call("ZREM", KEYS[2], ARGV[2])
  if redis.call("GET", KEYS[4]) == ARGV[2] then
    redis.call("DEL", KEYS[4])
  end
  return {"${ResourceSynchronizationStatus.Updated}", encodeResourceIds(added), encodeResourceIds(removed)}
end

redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[5])
if #KEYS > 4 then
  redis.call("SET", KEYS[4], ARGV[2], "PX", ARGV[7])
  redis.call("ZADD", KEYS[2], ARGV[3], ARGV[2])
else
  if redis.call("GET", KEYS[4]) == ARGV[2] then
    redis.call("DEL", KEYS[4])
  end
  redis.call("ZREM", KEYS[2], ARGV[2])
end
return {"${ResourceSynchronizationStatus.Updated}", encodeResourceIds(added), encodeResourceIds(removed)}
`;

export class RedisCacheProvider implements CacheProvider {
  async get(key: string): Promise<string | null> {
    const client = await redisClient();
    return client.get(key);
  }

  async set(key: string, value: string, expiresOn?: number): Promise<void> {
    const client = await redisClient();
    if (expiresOn === undefined) {
      await client.set(key, value);
      return;
    }
    await client.set(key, value, { EX: expiresOn });
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    const client = await redisClient();
    // returns false if key already exists (NX: true)
    const result = await client.set(key, value, { NX: true, PX: ttlMs });
    return result === "OK";
  }

  async delete(key: string): Promise<number> {
    const client = await redisClient();
    return client.del(key);
  }

  async getMany(keys: string[]): Promise<(string | null)[]> {
    if (keys.length === 0) return [];
    const client = await redisClient();
    return client.mGet(keys);
  }

  async executeScript(script: string, keys: string[], args: string[]): Promise<CacheScriptResult> {
    const client = await redisClient();
    return (await client.eval(script, { keys, arguments: args })) as CacheScriptResult;
  }

  async getSortedSetItemsByScore(
    key: string,
    min: number,
    max: number,
    limit: number,
  ): Promise<string[]> {
    const client = await redisClient();
    return client.zRangeByScore(key, min, max, {
      LIMIT: { offset: 0, count: limit },
    });
  }

  async removeSortedSetItem(key: string, member: string): Promise<number> {
    const client = await redisClient();
    return client.zRem(key, member);
  }

  async getKeysByPattern(pattern: string): Promise<string[]> {
    const client = await redisClient();
    return client.keys(pattern);
  }

  async pushValues(key: string, values: string[]): Promise<number> {
    if (values.length === 0) return 0;
    const client = await redisClient();
    return client.rPush(key, values);
  }

  async getListValues(key: string): Promise<string[]> {
    const client = await redisClient();
    return client.lRange(key, 0, -1);
  }

  async getListLength(key: string): Promise<number> {
    const client = await redisClient();
    return client.lLen(key);
  }
}

const defaultProvider = new RedisCacheProvider();

export const setValueOnCache = async ({
  key,
  value,
  expiresOn,
}: {
  key: string;
  value: string | object;
  expiresOn?: number;
}): Promise<void> => {
  await defaultProvider.set(
    key,
    typeof value === "string" ? value : JSON.stringify(value),
    expiresOn,
  );
};

export const getValueFromCache = async (key: string): Promise<string | null> =>
  defaultProvider.get(key);

export const delValueFromCache = async (key: string): Promise<number> =>
  defaultProvider.delete(key);

export class CacheService<T> {
  constructor(
    private readonly defaultExpiration = 3600,
    private readonly provider: CacheProvider = defaultProvider,
  ) {}

  async get(key: string): Promise<T | null> {
    const cachedData = await this.provider.get(key);
    return cachedData === null ? null : (JSON.parse(cachedData) as T);
  }

  async getRaw(key: string): Promise<string | null> {
    return this.provider.get(key);
  }

  async set(key: string, value: T, expiration = this.defaultExpiration): Promise<void> {
    await this.provider.set(key, JSON.stringify(value), expiration);
  }

  async setRaw(key: string, value: string, expiration?: number): Promise<void> {
    await this.provider.set(key, value, expiration);
  }

  async delete(key: string): Promise<void> {
    await this.provider.delete(key);
  }

  async getOrSet(
    key: string,
    fetchFunction: () => Promise<T>,
    expiration = this.defaultExpiration,
  ): Promise<T> {
    const cachedData = await this.get(key);
    if (cachedData !== null) return cachedData;

    const fetchedData = await fetchFunction();
    await this.set(key, fetchedData, expiration);
    return fetchedData;
  }

  async setIfAbsent(key: string, token: string, ttlMs: number): Promise<boolean> {
    return this.provider.setIfAbsent(key, token, ttlMs);
  }

  async releaseLock(key: string, token: string): Promise<void> {
    await this.provider.executeScript(releaseLockScript, [key], [token]);
  }

  async incrementRateLimit(key: string, windowMs: number): Promise<number> {
    const count = await this.provider.executeScript(
      incrementWindowScript,
      [key],
      [String(windowMs)],
    );
    if (typeof count !== "number") {
      throw new Error("Redis returned an invalid rate-limit count");
    }
    return count;
  }

  async reserveResources(input: ResourceReservationInput): Promise<ResourceReservationResult> {
    const result = await this.provider.executeScript(
      resourceReservationScript,
      [
        input.recordKey,
        input.expiryKey,
        input.idempotencyKey,
        input.activeHoldKey,
        ...input.resourceKeys,
      ],
      [
        input.recordValue,
        input.reservationId,
        String(input.expiresAtMs),
        String(input.recordRetentionMs),
        String(input.resourceTtlMs),
      ],
    );
    if (
      !Array.isArray(result) ||
      typeof result[0] !== "number" ||
      (result[0] !== 0 && result[0] !== 1 && result[0] !== 2 && result[0] !== 3) ||
      typeof result[1] !== "string"
    ) {
      throw new Error("Redis returned an invalid resource reservation result");
    }
    if (result[0] === 0) return { status: ResourceReservationStatus.Conflict };
    if (result[0] === 3) {
      return {
        status: ResourceReservationStatus.ActiveHoldExists,
        reservationId: result[1],
      };
    }
    return {
      status:
        result[0] === 1 ? ResourceReservationStatus.Reserved : ResourceReservationStatus.Existing,
      reservationId: result[1],
    };
  }

  async synchronizeResources(
    input: ResourceSynchronizationInput,
  ): Promise<ResourceSynchronizationResult> {
    if (input.resourceKeys.length !== input.resourceIds.length) {
      throw new Error("Resource keys and IDs must have the same length");
    }
    const result = await this.provider.executeScript(
      resourceSynchronizationScript,
      [
        input.recordKey,
        input.expiryKey,
        input.revisionKey,
        input.activeHoldKey,
        ...input.resourceKeys,
      ],
      [
        input.recordValue,
        input.reservationId,
        String(input.expiresAtMs),
        input.resourceKeyPrefix,
        String(input.recordRetentionMs),
        String(input.revision),
        String(input.resourceTtlMs),
        ...input.resourceIds,
      ],
    );
    if (
      !Array.isArray(result) ||
      typeof result[0] !== "string" ||
      !Object.values(ResourceSynchronizationStatus).includes(
        result[0] as ResourceSynchronizationStatus,
      ) ||
      typeof result[1] !== "string" ||
      typeof result[2] !== "string"
    ) {
      throw new Error("Redis returned an invalid resource synchronization result");
    }
    let addedResourceIds: unknown;
    let removedResourceIds: unknown;
    try {
      addedResourceIds = JSON.parse(result[1]);
      removedResourceIds = JSON.parse(result[2]);
    } catch (cause) {
      throw new Error("Redis returned invalid synchronized resource IDs", { cause });
    }
    if (
      !Array.isArray(addedResourceIds) ||
      !addedResourceIds.every((id) => typeof id === "string") ||
      !Array.isArray(removedResourceIds) ||
      !removedResourceIds.every((id) => typeof id === "string")
    ) {
      throw new Error("Redis returned invalid synchronized resource IDs");
    }
    return {
      status: result[0] as ResourceSynchronizationResult["status"],
      addedResourceIds,
      removedResourceIds,
    };
  }

  async finalizeReservation(input: FinalizeReservationInput): Promise<string[]> {
    if (input.resourceKeys.length !== input.resourceIds.length) {
      throw new Error("Resource keys and IDs must have the same length");
    }
    const activeHoldKey = input.activeHoldKey ?? `${input.recordKey}:no-fan`;
    const result = await this.provider.executeScript(
      reservationFinalizationScript,
      [input.recordKey, input.expiryKey, activeHoldKey, ...input.resourceKeys],
      [
        input.reservationId,
        input.status,
        input.recordValue,
        String(input.recordRetentionMs),
        ...input.resourceIds,
      ],
    );
    if (!Array.isArray(result) || !result.every((resourceId) => typeof resourceId === "string")) {
      throw new Error("Redis returned an invalid reservation finalization result");
    }
    return result;
  }

  async getMany(keys: string[]): Promise<(string | null)[]> {
    return this.provider.getMany(keys);
  }

  async getSortedSetItemsByScore(
    key: string,
    min: number,
    max: number,
    limit: number,
  ): Promise<string[]> {
    return this.provider.getSortedSetItemsByScore(key, min, max, limit);
  }

  async removeSortedSetItem(key: string, member: string): Promise<number> {
    return this.provider.removeSortedSetItem(key, member);
  }

  async setBuffersCache(key: string, buffers: Buffer[]): Promise<void> {
    await this.provider.pushValues(
      key,
      buffers.map((buffer) => buffer.toString("binary")),
    );
  }

  async resetBufferCache(key: string, buffer: Buffer): Promise<void> {
    await this.provider.delete(key);
    await this.provider.pushValues(key, [buffer.toString("binary")]);
  }

  async pushBufferToCache(key: string, buffer: Buffer): Promise<void> {
    await this.provider.pushValues(key, [buffer.toString("binary")]);
  }

  async getCachedBuffers(key: string, del = false): Promise<Buffer[] | null> {
    const stringBuffers = await this.provider.getListValues(key);
    if (stringBuffers.length === 0) return null;

    const buffers = stringBuffers.map((item) => Buffer.from(item, "binary"));
    if (del) await this.provider.delete(key);
    return buffers;
  }

  async copyCachedBuffers(sourceKey: string, destinationKey: string): Promise<boolean> {
    const result = await this.provider.delete(destinationKey);
    const buffers = await this.getCachedBuffers(sourceKey);
    if (!buffers) return false;
    await this.setBuffersCache(destinationKey, buffers);
    return result > 0;
  }

  async getValuesByPattern(pattern: string): Promise<T[]> {
    const keys = await this.provider.getKeysByPattern(pattern);
    const values = await this.provider.getMany(keys);
    return values
      .filter((value): value is string => value !== null)
      .map((value) => JSON.parse(value) as T);
  }

  async getCachedBuffersLength(key: string): Promise<number> {
    return this.provider.getListLength(key);
  }
}
