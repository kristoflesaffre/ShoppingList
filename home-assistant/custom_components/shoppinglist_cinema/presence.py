"""Room presence for the kitchen tablet (bridge 1.38.0).

The SONOFF SNZB-06P24 in the kitchen tells the tablet on the Kalender tab whether someone is there: bright when
someone is, always-on when nobody is, black after 8 hours without anyone. The Pi writes one small record per room
in cinemaPlayback (the table the tablet already reads live; parsePlayback ignores it), on every change and every
PRESENCE_EVERY s as a heartbeat. The app falls back to its touch timer when the record is missing or stale.
"""

PRESENCE_ROOMS = {'keuken': 'binary_sensor.sonoff_snzb_06p24_3'}
PRESENCE_EVERY = 300


def presence_payload(room, state, changed_ms, now_ms):
    """The record for one room. present is None when the sensor is unavailable (the app then falls back)."""
    value = getattr(state, 'state', None)
    present = True if value == 'on' else False if value == 'off' else None
    return {'kind': 'presence', 'room': room, 'present': present,
            'since': int(changed_ms) if present is not None and changed_ms else None, 'at': int(now_ms)}


def presence_record(owner, room):
    return f'{owner}:presence:{room}'
