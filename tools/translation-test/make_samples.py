"""Test texts: app texts that exist in all four languages (apps/src/i18n/), plus English
announcement and chat lines.
  python make_samples.py <repo root> samples.json"""
import io, json, re, sys

root = sys.argv[1]
keys = ['chat.endExplain', 'updates.empty', 'updates.noUpcoming', 'settings.languageNote', 'chat.signInIntro',
        'chat.reportThanks', 'chat.assignedEmpty', 'updates.notConnected']
par = {}
for lang in ['en', 'es', 'ru', 'hy']:
    s = io.open(f'{root}/apps/src/i18n/{lang}.ts', encoding='utf-8').read()
    for k in keys:
        m = re.search(r"'" + re.escape(k) + r"':\s*'((?:[^'\\]|\\.)*)'", s)
        par.setdefault(k, {})[lang] = m.group(1).replace("\\'", "'")
english = {
    'club_fair': 'Meet every club at Burbank High in one place. Sign up at the tables or online before the deadline. '
                 'Robotics, drama, choir, the newspaper and more will show what they do, and club leaders will answer '
                 'questions about meetings and dues.',
    'college_visit': 'A representative from UCLA will visit the College and Career Center on Thursday at lunch. '
                     'Seniors who want to attend must sign up by Tuesday.',
    'volunteer': 'Students can earn service hours by helping at the food bank on Saturday from 9 AM to noon. '
                 'Bring a signed permission form.',
    'chat_1': 'Hi, where is the counseling office?',
    'chat_2': 'It is in Building 1 on the first floor, next to the library.',
    'chat_3': "I'm new here and I don't know anyone. Is there a club for new students?",
    'chat_4': 'Thanks, I found it!',
}
json.dump({'parallel': par, 'english': english}, io.open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(par), 'app texts,', len(english), 'English texts')
