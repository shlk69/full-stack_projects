
// src/gateway/circuit-breaker.utils.js

import { redis } from "../config/redis.js";

const FAILURE_THRESHOLD = 5;
const OPEN_DURATION_MS = 30_000;
const MAX_HALF_OPEN_PROBES = 2;
const SUCCESS_THRESHOLD = 2;
const KEY_EXPIRY_SECONDS = 86_400;

const getCircuitKey = (apiConfigurationId) => {
    return `gateflow:circuit:${apiConfigurationId}`;
};

// Atomically check circuit state and acquire permission.
const ACQUIRE_CIRCUIT_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local openDuration = tonumber(ARGV[2])
local maxProbes = tonumber(ARGV[3])
local expiry = tonumber(ARGV[4])

local state = redis.call("HGET", key, "state") or "CLOSED"

if state == "OPEN" then
    local openUntil = tonumber(redis.call("HGET", key, "openUntil") or "0")

    if now < openUntil then
        return {0, "OPEN"}
    end

    redis.call("HSET", key,
        "state", "HALF_OPEN",
        "probes", 0,
        "successes", 0
    )

    state = "HALF_OPEN"
end

if state == "HALF_OPEN" then
    local probes = tonumber(redis.call("HGET", key, "probes") or "0")

    if probes >= maxProbes then
        return {0, "HALF_OPEN"}
    end

    redis.call("HINCRBY", key, "probes", 1)
    redis.call("EXPIRE", key, expiry)

    return {1, "HALF_OPEN"}
end

redis.call("EXPIRE", key, expiry)

return {1, "CLOSED"}
`;

const RECORD_SUCCESS_SCRIPT = `
local key = KEYS[1]
local permitState = ARGV[1]
local successThreshold = tonumber(ARGV[2])
local expiry = tonumber(ARGV[3])

local state = redis.call("HGET", key, "state") or "CLOSED"

-- Ignore results from requests that did not enter in this state.
if state ~= permitState then
    return state
end

if state == "HALF_OPEN" then
    local successes = redis.call("HINCRBY", key, "successes", 1)

    if successes >= successThreshold then
        redis.call("HSET", key,
            "state", "CLOSED",
            "failures", 0,
            "probes", 0,
            "successes", 0,
            "openUntil", 0
        )
    end

elseif state == "CLOSED" then
    redis.call("HSET", key, "failures", 0)
end

redis.call("EXPIRE", key, expiry)

return redis.call("HGET", key, "state") or "CLOSED"
`;

const RECORD_FAILURE_SCRIPT = `
local key = KEYS[1]
local permitState = ARGV[1]
local now = tonumber(ARGV[2])
local failureThreshold = tonumber(ARGV[3])
local openDuration = tonumber(ARGV[4])
local expiry = tonumber(ARGV[5])

local state = redis.call("HGET", key, "state") or "CLOSED"

-- Ignore results from requests that did not enter in this state.
if state ~= permitState then
    return state
end

if state == "HALF_OPEN" then
    redis.call("HSET", key,
        "state", "OPEN",
        "openUntil", now + openDuration,
        "probes", 0,
        "successes", 0
    )

elseif state == "CLOSED" then
    local failures = redis.call("HINCRBY", key, "failures", 1)

    if failures >= failureThreshold then
        redis.call("HSET", key,
            "state", "OPEN",
            "openUntil", now + openDuration,
            "probes", 0,
            "successes", 0
        )
    end
end

redis.call("EXPIRE", key, expiry)

return redis.call("HGET", key, "state") or "CLOSED"
`;

export const acquireCircuitPermit = async (apiConfigurationId) => {
    const key = getCircuitKey(apiConfigurationId);

    const result = await redis.eval(
        ACQUIRE_CIRCUIT_SCRIPT,
        1,
        key,
        Date.now(),
        OPEN_DURATION_MS,
        MAX_HALF_OPEN_PROBES,
        KEY_EXPIRY_SECONDS
    );

    return {
        allowed: Number(result[0]) === 1,
        state: result[1],
    };
};

export const recordCircuitSuccess = async (
    apiConfigurationId,
    permitState
) => {
    if (!["CLOSED", "HALF_OPEN"].includes(permitState)) {
        return null;
    }

    const key = getCircuitKey(apiConfigurationId);

    return redis.eval(
        RECORD_SUCCESS_SCRIPT,
        1,
        key,
        permitState,
        SUCCESS_THRESHOLD,
        KEY_EXPIRY_SECONDS
    );
};

export const recordCircuitFailure = async (
    apiConfigurationId,
    permitState
) => {
    if (!["CLOSED", "HALF_OPEN"].includes(permitState)) {
        return null;
    }

    const key = getCircuitKey(apiConfigurationId);

    return redis.eval(
        RECORD_FAILURE_SCRIPT,
        1,
        key,
        permitState,
        Date.now(),
        FAILURE_THRESHOLD,
        OPEN_DURATION_MS,
        KEY_EXPIRY_SECONDS
    );
};

export const getCircuitState = async (apiConfigurationId) => {
    const key = getCircuitKey(apiConfigurationId);

    const result = await redis.hgetall(key);

    return {
        state: result.state || "CLOSED",
        failures: Number(result.failures || 0),
        probes: Number(result.probes || 0),
        successes: Number(result.successes || 0),
        openUntil: Number(result.openUntil || 0),
    };
};
