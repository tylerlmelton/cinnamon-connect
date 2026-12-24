'use strict';

var PROTOCOL_VERSION = 7;

var INCOMING_CAPABILITIES = [
    'kdeconnect.ping',
    'kdeconnect.battery',
    'kdeconnect.findmyphone.request',
    'kdeconnect.share.request',
    'kdeconnect.clipboard',
    'kdeconnect.clipboard.connect',
    'kdeconnect.notification',
    'kdeconnect.mpris.request',
    'kdeconnect.mousepad.request',
    'kdeconnect.sftp',
    'kdeconnect.telephony',
    'kdeconnect.sms.messages',
    'kdeconnect.runcommand.request',
];

var OUTGOING_CAPABILITIES = [
    'kdeconnect.ping',
    'kdeconnect.battery.request',
    'kdeconnect.findmyphone.request',
    'kdeconnect.share.request',
    'kdeconnect.clipboard',
    'kdeconnect.clipboard.connect',
    'kdeconnect.notification.request',
    'kdeconnect.mpris',
    'kdeconnect.mousepad.keyboardstate',
    'kdeconnect.sftp.request',
    'kdeconnect.sms.request',
    'kdeconnect.sms.request_conversations',
    'kdeconnect.sms.request_conversation',
    'kdeconnect.runcommand',
];

function createPacket(type, body = {}) {
    return {
        id: Date.now(),
        type,
        body,
    };
}

function createIdentityPacket(config, tcpPort) {
    return createPacket('kdeconnect.identity', {
        deviceId: config.deviceId,
        deviceName: config.deviceName,
        deviceType: 'desktop',
        protocolVersion: PROTOCOL_VERSION,
        tcpPort,
        incomingCapabilities: INCOMING_CAPABILITIES,
        outgoingCapabilities: OUTGOING_CAPABILITIES,
    });
}

function serializePacket(packet) {
    return `${JSON.stringify(packet)}\n`;
}

function parsePacket(line) {
    if (!line || !line.trim()) {
        return null;
    }
    const packet = JSON.parse(line);
    if (!packet || typeof packet.type !== 'string' || typeof packet.body !== 'object') {
        throw new Error('Malformed KDE Connect packet');
    }
    return packet;
}
