import { buildFcmMulticastMessage, describeFcmPayload } from './firebase.service';

describe('Payload FCM de emergencia', () => {
  it('arma el aviso del dueño como data-only de alta prioridad y sin bloque notification', () => {
    const message = buildFcmMulticastMessage(
      ['owner-token'],
      'EMERGENCIA',
      'Ana se ha caído.',
      {
        type: 'EMERGENCY_FULLSCREEN',
        alertId: '9',
        deviceId: 'CA-1',
        adultoNombre: 'Ana',
        bpm: '80',
        estado: 'ESPERANDO',
        fullscreen: 'true',
      },
      { dataOnly: true, ttlMs: 60_000 },
    );

    expect(message.notification).toBeUndefined();
    expect(message.android?.notification).toBeUndefined();
    expect(message.android?.priority).toBe('high');
    expect(message.android?.ttl).toBe(60_000);
    expect(message.data).toMatchObject({
      type: 'EMERGENCY_FULLSCREEN',
      fullscreen: 'true',
      alertId: '9',
      title: 'EMERGENCIA',
      body: 'Ana se ha caído.',
    });
    expect(describeFcmPayload(message)).toContain('dataOnly=true');
    expect(describeFcmPayload(message)).toContain('hasNotification=false');
    expect(describeFcmPayload(message)).toContain('hasAndroidNotification=false');
    expect(describeFcmPayload(message)).toContain('androidPriority=high');
  });

  it('conserva el push normal con notification para miembros y ayuda', () => {
    const message = buildFcmMulticastMessage(
      ['member-token'],
      'EMERGENCIA',
      'Ana se ha caído.',
      { tipo: 'emergencia', fullscreen: 'false' },
    );

    expect(message.notification).toEqual({ title: 'EMERGENCIA', body: 'Ana se ha caído.' });
    expect(message.android?.notification).toMatchObject({
      channelId: 'cautelapp_notifications',
      priority: 'max',
    });
    expect(message.android?.priority).toBe('high');
    expect(describeFcmPayload(message)).toContain('dataOnly=false');
    expect(describeFcmPayload(message)).toContain('hasNotification=true');
  });
});
