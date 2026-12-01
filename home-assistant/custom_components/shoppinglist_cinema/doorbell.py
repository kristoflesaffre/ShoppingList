"""Someone at the door (bridge 1.40.0) and cameras on demand (bridge 1.41.0).

The Nest doorbell is linked to Home Assistant (integration «Google Nest»): a press changes `event.voordeur_voordeur_chime`.
The bridge then writes one small record in cinemaPlayback (`kind: "doorbell"`), which the tablets in dashboard mode
read live: they show the full-screen overlay «Er wordt aangebeld» with the live picture.

The picture itself goes straight from Google to the tablet (WebRTC). Only the handshake passes here: during
DOORBELL_WINDOW seconds after a ring the bridge looks every DOORBELL_POLL s for a command
`doorbell-offer:<slot>:<session>:<offer SDP, base64url>` (written by the app's server), asks the camera entity for an
answer and writes it to cinemaCompanionData «{owner}:doorbell-answer:<slot>».

Cameras on demand (1.41.0, the camera row on the tablet dashboard): the same command with a camera,
`doorbell-offer:<slot>:<session>:<camera object id>:<offer SDP>`. The ordinary queue loop notices it and opens the same
fast loop for CAMERA_WINDOW s. Nothing streams until a tablet asks; the sessions are closed when the loop ends.
"""
import base64
import binascii
import re

DOORBELL_CHIME = 'event.voordeur_voordeur_chime'
DOORBELL_CAMERA = 'camera.voordeur_voordeur'
DOORBELL_WINDOW = 120
# A tablet watches a camera at most 3 min; a little margin before the sessions are closed.
CAMERA_WINDOW = 200
DOORBELL_POLL = 0.5
DOORBELL_SLOTS = 4
ANSWER_TTL_MS = 60_000
OFFER_PREFIX = 'doorbell-offer:'
MAX_OFFER_BYTES = 24_000
_SESSION = re.compile(r'^[A-Za-z0-9-]{8,64}$')
_CAMERA = re.compile(r'^[a-z0-9_]{1,64}$')


def doorbell_record(owner):
    return f'{owner}:doorbell'


def answer_record(owner, slot):
    return f'{owner}:doorbell-answer:{slot}'


def is_ring(old_state, new_state):
    """A real press: a new timestamp on the chime entity, not Home Assistant starting or the entity coming back."""
    if old_state is None or new_state is None:
        return False
    new, old = getattr(new_state, 'state', None), getattr(old_state, 'state', None)
    if new in (None, '', 'unknown', 'unavailable') or old in (None, 'unavailable') or new == old:
        return False
    event_type = (getattr(new_state, 'attributes', None) or {}).get('event_type')
    return event_type in (None, 'ring')


def doorbell_payload(camera, now_ms):
    return {'kind': 'doorbell', 'camera': camera, 'at': int(now_ms)}


def parse_offer(action):
    """(slot, session, camera or None, sdp) for `doorbell-offer:<slot>:<session>[:<camera>]:<base64url SDP>`, else None."""
    if not isinstance(action, str) or not action.startswith(OFFER_PREFIX):
        return None
    parts = action[len(OFFER_PREFIX):].split(':')
    if len(parts) == 3:
        parts.insert(2, None)
    if len(parts) != 4 or not parts[0].isdigit() or not _SESSION.match(parts[1]):
        return None
    if parts[2] is not None and not _CAMERA.match(parts[2]):
        return None
    slot = int(parts[0])
    if not 0 <= slot < DOORBELL_SLOTS or len(parts[3]) > MAX_OFFER_BYTES * 4 // 3 + 4:
        return None
    try:
        sdp = base64.urlsafe_b64decode(parts[3] + '=' * (-len(parts[3]) % 4)).decode('utf-8')
    except (binascii.Error, ValueError, UnicodeDecodeError):
        return None
    if not sdp.startswith('v=0') or len(sdp) > MAX_OFFER_BYTES:
        return None
    return slot, parts[1], parts[2], sdp


def answer_from(message):
    """What the camera sent back: ('answer', sdp), ('error', code) or None (an ICE candidate: Nest needs none)."""
    answer = getattr(message, 'answer', None)
    if isinstance(answer, str) and answer.startswith('v=0'):
        return 'answer', answer
    if type(message).__name__ == 'WebRTCError' or getattr(message, 'code', None):
        return 'error', str(getattr(message, 'code', None) or 'webrtc-error')[:60]
    return None
