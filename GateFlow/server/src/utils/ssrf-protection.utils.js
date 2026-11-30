// src/utils/ssrf-protection.utils.js

import dns from "node:dns/promises";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";

const BLOCKED_HOST_SUFFIXES = [
    ".localhost",
    ".local",
    ".internal",
    ".lan",
    ".home",
    ".test",
    ".invalid",
    ".example",
];
export class UpstreamSecurityError extends Error {
    constructor(message) {
        super(message);
        this.name = "UpstreamSecurityError";
    }
}

const normalizeHostname = (hostname) => {
    return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
};

const isPublicIp = (address) => {
    try {
        const parsedAddress = ipaddr.parse(address);

        // Reject IPv4-mapped IPv6 addresses rather than trying to interpret them.
        if (
            parsedAddress.kind() === "ipv6" &&
            parsedAddress.isIPv4MappedAddress()
        ) {
            return false;
        }

        // Only globally routable unicast addresses are allowed.
        return parsedAddress.range() === "unicast";
    } catch {
        return false;
    }
};

const validateHostname = (hostname) => {
    const normalizedHostname = normalizeHostname(hostname);

    if (!normalizedHostname) {
        throw new Error("Upstream hostname is missing");
    }

    if (
        BLOCKED_HOST_SUFFIXES.some((suffix) =>
            normalizedHostname.endsWith(suffix)
        )
    ) {
        throw new Error("Internal hostnames are not allowed");
    }

    // IP literals are validated separately.
    if (net.isIP(normalizedHostname)) {
        return normalizedHostname;
    }

    // Reject single-label hostnames such as "localhost" or "database".
    if (!normalizedHostname.includes(".")) {
        throw new Error("Single-label hostnames are not allowed");
    }

    return normalizedHostname;
};

const resolvePublicAddresses = async (hostname) => {
    const normalizedHostname = validateHostname(hostname);

    // Handle IP literals without DNS lookup.
    if (net.isIP(normalizedHostname)) {
        if (!isPublicIp(normalizedHostname)) {
            throw new Error("Private or reserved IP addresses are not allowed");
        }

        return [
            {
                address: normalizedHostname,
                family: net.isIP(normalizedHostname),
            },
        ];
    }

    let addresses;

    try {
        addresses = await dns.lookup(normalizedHostname, {
            all: true,
            verbatim: true,
        });
    } catch {
        throw new Error("Unable to resolve upstream hostname");
    }

    if (!addresses.length) {
        throw new Error("Upstream hostname has no DNS records");
    }

    // Reject the hostname if ANY returned address is unsafe.
    // Do not simply select a public address while ignoring a private one.
    for (const record of addresses) {
        if (!isPublicIp(record.address)) {
            throw new Error("Upstream hostname resolves to a private or reserved IP");
        }
    }

    return addresses;
};

export const resolveAndPinUpstream = async (inputUrl) => {
    let upstreamUrl;

    try {
        upstreamUrl = new URL(inputUrl);
    } catch {
        throw new Error("Invalid upstream URL");
    }

    if (!["http:", "https:"].includes(upstreamUrl.protocol)) {
        throw new Error("Only HTTP and HTTPS upstream URLs are allowed");
    }

    if (upstreamUrl.username || upstreamUrl.password) {
        throw new Error("Credentials inside upstream URLs are not allowed");
    }

    if (upstreamUrl.hash) {
        upstreamUrl.hash = "";
    }

    const hostname = normalizeHostname(upstreamUrl.hostname);
    const addresses = await resolvePublicAddresses(hostname);

    // Pin the connection to one of the validated addresses.
    // The hostname in the URL remains unchanged for HTTP Host and TLS SNI.
    const selectedAddress = addresses[0];

    const pinnedLookup = (requestedHostname, options, callback) => {
        if (normalizeHostname(requestedHostname) !== hostname) {
            return callback(new Error("Unexpected DNS lookup hostname"));
        }

        if (options?.all) {
            return callback(null, [selectedAddress]);
        }

        return callback(
            null,
            selectedAddress.address,
            selectedAddress.family
        );
    };

    const httpAgent = new http.Agent({
        keepAlive: false,
        lookup: pinnedLookup,
    });

    const httpsAgent = new https.Agent({
        keepAlive: false,
        lookup: pinnedLookup,
    });

    return {
        url: upstreamUrl,
        httpAgent,
        httpsAgent,
        destroy() {
            httpAgent.destroy();
            httpsAgent.destroy();
        },
    };
};