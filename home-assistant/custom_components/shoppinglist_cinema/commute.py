"""On the way home (bridge 1.39.0).

Home Assistant automations («Kristof onderweg naar huis», …) decide when someone leaves work, ask Waze for the drive
home and fire the event `shoppinglist_commute`. The bridge turns that event into one small record per person in
cinemaPlayback (the table the app already reads live; parsePlayback ignores it): the dashboard and the agenda then show
«Kristof is onderweg · thuis rond 18:25» until he is home. No location goes to the app, only the state and the times.
"""

COMMUTE_EVENT = 'shoppinglist_commute'
COMMUTE_STATES = ('onderweg', 'thuis', 'uit')


def _ms(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0:
        return None
    # Seconds (Home Assistant's timestamp()) or milliseconds both work.
    return int(number * 1000) if number < 10_000_000_000 else int(number)


def commute_payload(data, now_ms):
    """The record for one event, or None when the event is not usable."""
    if not isinstance(data, dict):
        return None
    person = str(data.get('person') or '').strip().lower()
    state = str(data.get('state') or '').strip().lower()
    if not person or not person.isidentifier() or state not in COMMUTE_STATES:
        return None
    try:
        minutes = round(float(data.get('minutes')))
    except (TypeError, ValueError):
        minutes = None
    if minutes is not None and not 0 <= minutes <= 600:
        minutes = None
    place = str(data.get('from') or '').strip()[:40] or None
    return {'kind': 'commute', 'person': person, 'state': state, 'from': place,
            'departedAt': _ms(data.get('departed_at')), 'eta': _ms(data.get('eta')),
            'minutes': minutes, 'at': int(now_ms)}


def commute_record(owner, person):
    return f'{owner}:commute:{person}'
