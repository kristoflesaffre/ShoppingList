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

Local cameras (1.42.0, the SONOFF CAM-PT2 through ONVIF + go2rtc): go2rtc answers without addresses in the SDP and
sends its ICE candidates afterwards. The bridge collects them for a moment and puts them into the answer
(`with_candidates`), so the tablet can reach the Pi on the home network. Nest answers already carry their own.

Turning a camera (1.43.0): a swipe on the live screen becomes `camera-move:<camera object id>:<left|right|up|down>`. The
same fast loop picks it up and calls `onvif.ptz` with one small RelativeMove step (CAM-PT2).
"""
import base64
import binascii
import re

DOORBELL_CHIME = 'event.voordeur_voordeur_chime'
DOORBELL_CAMERA = 'camera.voordeur_voordeur'
DOORBELL_WINDOW = 120
# How long the bridge waits for go2rtc's ICE candidates after an answer without any (Nest answers carry them).
CANDIDATE_WAIT = 1.5
CANDIDATE_QUIET = 0.3
# A tablet watches a camera at most 3 min; a little margin before the sessions are closed.
CAMERA_WINDOW = 200
DOORBELL_POLL = 0.5
DOORBELL_SLOTS = 4
ANSWER_TTL_MS = 60_000
OFFER_PREFIX = 'doorbell-offer:'
MOVE_PREFIX = 'camera-move:'
# One swipe = one step; the CAM-PT2 refuses a RelativeMove without a speed.
PTZ_STEP = 0.12
PTZ_SPEED = 0.6
_MOVES = {'left': ('pan', 'LEFT'), 'right': ('pan', 'RIGHT'), 'up': ('tilt', 'UP'), 'down': ('tilt', 'DOWN')}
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


def is_camera_command(action):
    """Offers and moves: both belong to the fast camera loop, never to the ordinary queue."""
    return isinstance(action, str) and (action.startswith(OFFER_PREFIX) or action.startswith(MOVE_PREFIX))


def parse_move(action):
    """(camera entity id, onvif.ptz data) for `camera-move:<camera>:<direction>`, else None."""
    if not isinstance(action, str) or not action.startswith(MOVE_PREFIX):
        return None
    parts = action[len(MOVE_PREFIX):].split(':')
    if len(parts) != 2 or not _CAMERA.match(parts[0]) or parts[1] not in _MOVES:
        return None
    axis, direction = _MOVES[parts[1]]
    return f'camera.{parts[0]}', {axis: direction, 'move_mode': 'RelativeMove', 'distance': PTZ_STEP, 'speed': PTZ_SPEED}


def candidate_from(message):
    """(`a=candidate:…` line, m-line index or None, mid or None) for an ICE candidate message, else None."""
    if getattr(message, 'answer', None) is not None:
        return None
    raw = getattr(message, 'candidate', None)
    if raw is None:
        return None
    if isinstance(raw, str):
        line, mid, index = raw, None, None
    else:
        line = getattr(raw, 'candidate', None)
        mid = getattr(raw, 'sdp_mid', None)
        index = getattr(raw, 'sdp_m_line_index', None)
    if not isinstance(line, str):
        return None
    line = line.strip()
    if line.startswith('a='):
        line = line[2:]
    if not line.startswith('candidate:') or len(line) > 300 or '\n' in line or '\r' in line:
        return None
    return 'a=' + line, index if isinstance(index, int) else None, mid if isinstance(mid, str) else None


def with_candidates(sdp, candidates):
    """The answer SDP with the collected candidates in their media sections (the first one when unknown)."""
    if not candidates or not isinstance(sdp, str):
        return sdp
    lines = sdp.replace('\r\n', '\n').rstrip('\n').split('\n')
    starts = [i for i, line in enumerate(lines) if line.startswith('m=')]
    if not starts:
        return sdp
    ends = starts[1:] + [len(lines)]
    mids = []
    for start, end in zip(starts, ends):
        mid = next((line[6:] for line in lines[start:end] if line.startswith('a=mid:')), None)
        mids.append(mid)
    extra = [[] for _ in starts]
    present = set(lines)
    for line, index, mid in candidates:
        if line in present:
            continue
        if index is not None and 0 <= index < len(starts):
            section = index
        elif mid is not None and mid in mids:
            section = mids.index(mid)
        else:
            section = 0
        extra[section].append(line)
        present.add(line)
    out = lines[:starts[0]]
    for section, (start, end) in enumerate(zip(starts, ends)):
        out += lines[start:end] + extra[section]
    return '\r\n'.join(out) + '\r\n'


def answer_from(message):
    """What the camera sent back: ('answer', sdp), ('error', code) or None (an ICE candidate: Nest needs none)."""
    answer = getattr(message, 'answer', None)
    if isinstance(answer, str) and answer.startswith('v=0'):
        return 'answer', answer
    if type(message).__name__ == 'WebRTCError' or getattr(message, 'code', None):
        return 'error', str(getattr(message, 'code', None) or 'webrtc-error')[:60]
    return None
