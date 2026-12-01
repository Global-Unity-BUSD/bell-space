# Translation test: Opus-MT on a small server (2026-12-01)

Could the school server run a translator next to the website and database? The
planned server has 4 cores, 4 GB of memory and 25 to 40 GB of disk. This test ran
Opus-MT there (simulated on a laptop) in every direction between English, Spanish,
Russian and Armenian. Nothing was built into Bell Space; the summary and the next
steps are in [translations.md](translations.md#machine-translation-test-2026-12-01).

How to run it again (for example with another model):
[../tools/translation-test/README.md](../tools/translation-test/README.md). The raw
results are in `tools/translation-test/results/`.

## Setup

* **Model:** Opus-MT from the University of Helsinki: six one-direction models
  (`Helsinki-NLP/opus-mt-en-es`, `es-en`, `en-ru`, `ru-en`, `en-hy`, `hy-en`), compressed
  to int8 with CTranslate2 4.6.0. Pairs without English go through English (two steps).
* **Machine:** Intel Core Ultra 5 226V laptop, Docker Desktop. The database, the Bell
  Space server and the translator shared 4 cores (`--cpuset-cpus 0-3`); the translator
  was limited to 2 cores and 1 GB of memory with no swap.
* **Texts:** 8 app texts that exist in all four languages (`apps/src/i18n/`), translated
  in all 12 directions (96 translations), and 7 English texts (3 announcements in the
  College and Career Center style, 4 chat lines) translated to each language and back
  (21 translations).

## Size and speed

| | Result |
| --- | --- |
| Memory with all six models loaded | 560 MB; at most 609 MB while translating (limit 1 GB, never exceeded) |
| Disk | 1.33 GB (Docker image with the models) |
| Start-up | 2 s to load all six models |
| Total translating time | 44 s for 117 translations |

Per direction (the 8 app texts, 30 to 100 characters each):

| From → to | Through English | Median time | Slowest | chrF vs. the app's own text |
| --- | --- | --- | --- | --- |
| English → Spanish | no | 200 ms | 365 ms | 65 |
| English → Russian | no | 230 ms | 381 ms | 42 |
| English → Armenian | no | 242 ms | 536 ms | 34 |
| Spanish → English | no | 220 ms | 343 ms | 59 |
| Spanish → Russian | yes | 412 ms | 771 ms | 41 |
| Spanish → Armenian | yes | 452 ms | 731 ms | 36 |
| Russian → English | no | 233 ms | 470 ms | 48 |
| Russian → Spanish | yes | 464 ms | 827 ms | 51 |
| Russian → Armenian | yes | 516 ms | 707 ms | 40 |
| Armenian → English | no | 258 ms | 299 ms | 45 |
| Armenian → Spanish | yes | 470 ms | 645 ms | 44 |
| Armenian → Russian | yes | 492 ms | 947 ms | 37 |

chrF compares the machine translation with the app's own translation, character by
character (0 to 100; higher is closer). The app's translations are drafts written for
the app, so this is only a rough guide; the examples below say more.

Longer text: a 233-character announcement took 0.6 to 0.9 s, a short chat line 0.1 to 0.4 s.

## The website while translating

`GET /v1/updates` (server and database) every 50 ms, from the same laptop:

| | Requests | Errors | Median | 95% under | Slowest |
| --- | --- | --- | --- | --- | --- |
| Idle | 328 | 0 | 5.9 ms | 27.5 ms | 104 ms |
| While translating | 408 | 0 | 7.5 ms | 27.3 ms | 46 ms |

The translator did not slow the website noticeably.

## Examples

Each English text, its translation, and that translation put back into English with
the reverse model (a way to see what the translation says without reading the language).

**Club fair** (233 characters): Meet every club at Burbank High in one place. Sign up at the tables or online before the deadline. Robotics, drama, choir, the newspaper and more will show what they do, and club leaders will answer questions about meetings and dues.

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 853 ms | Conoce a todos los clubes de la secundaria Burbank en un solo lugar. Regístrese en las mesas o en línea antes de la fecha límite. La robótica, el drama, el coro, el periódico y más mostrarán lo que hacen, y los líderes del club responderán preguntas sobre reuniones y cuotas. | Meet every club in Burbank High in one place. Register at the tables or online before the deadline. Robotics, drama, choir, newspaper and more will show what they do, and club leaders will answer questions about meetings and quotas. |
| Russian | 567 ms | Встретимся со всеми клубами в школе Бербанка в одном месте. Зарегистрируйтесь на столе или в сети до истечения крайнего срока. Робототехника, драма, хор, газета и другие будут показывать, что они делают, а руководители клубов ответят на вопросы о встречах и взносах. | Meet all the clubs at Burbank High in one place. Register on the table or online before the deadline. Robotics, drama, choir, newspaper, and others will show what they're doing, and club leaders will answer questions about meetings and contributions. |
| Armenian | 948 ms | Հանդիպեք Բուբանում գտնվող յուրաքանչյուր շարժական ստեղնաշար: Սենյակներում կամ առցանց կայքում տեղադրեք դրանք մահացածների առջեւ ։ Ռոբոտները, երգչախումբը, երգչախումբը եւ ավելի շատ կբացատրեն, թե ինչ են նրանք անում, եւ ցայտուն առաջնորդները կպատասխանի հանդիպումների եւ հարկերի վերաբերյալ ։ | Each mobile device in the parking lot of the world - in groups or online - put it before the dead. The choir, the choir, and more explain what they are doing and how powerful leaders respond to meetings and taxes. |

**College visit** (141 characters): A representative from UCLA will visit the College and Career Center on Thursday at lunch. Seniors who want to attend must sign up by Tuesday.

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 748 ms | Un representante de UCLA visitará el Colegio y el Centro de Carrera el jueves en el almuerzo. Los mayores que quieran asistir deben inscribirse el martes. | A UCLA representative will visit the College and Career Center on Thursday at lunch. Older people who want to attend must register on Tuesday. |
| Russian | 371 ms | В четверг, за обедом, представитель ОАКЛА посетит Колледж и Центр профессиональной подготовки. Старшины, желающие присутствовать, должны записаться к вторнику. | On Thursday, at lunch, a representative of the United Kingdom of Great Britain and Northern Ireland will visit the College and Training Centre. Seniors wishing to attend are required to sign up by Tuesday. |
| Armenian | 417 ms | ԱՄՆ - ից եկած ներկայացուցիչը կ այցելի Կոլումբիայի եւ Կարիերայի կենտրոնական կենտրոնը ճաշի ժամին ։ Նրանք, ովքեր ցանկանում են ներկա լինել, պետք է երեքշաբթի օրը նշանագրեն ։ | From the United States, a representative will visit the center of Brooklyn and the central part of the afternoon at lunch. Those who want to be present must be present on Tuesday. |

**Volunteer** (122 characters): Students can earn service hours by helping at the food bank on Saturday from 9 AM to noon. Bring a signed permission form.

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 428 ms | Los estudiantes pueden ganar horas de servicio ayudando en el banco de alimentos el sábado de 9 am a mediodía. Traiga un formulario de permiso firmado. | Students can earn hours of service by helping out at the food bank on Saturday from 9 am to noon. Bring a signed permit form. |
| Russian | 453 ms | Учащиеся могут зарабатывать часы работы, помогая в продовольственном банке в субботу с 9 утра до полудня. Принеси подписанный бланк разрешения. | Students can earn their working hours by helping them with food banks on Saturday from 9 a.m. to noon. Bring me the signed permit form. |
| Armenian | 496 ms | Աշակերտները կարող են ժամեր տրամադրել ՝ օգնելով, որ 9 – ից մինչեւ կեսօրվա օրը սննդամթերք գտնեն ։ Բլեսինգը ստորագրեց այդ փաստաթուղթը ։ | The students may spend hours helping them find food from 9 to 9: 00 a.m. until noon. The Egyptian court official told them: "You must not commit adultery. " |

**Chat: where is the counseling office?** (35 characters): Hi, where is the counseling office?

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 141 ms | Hola, ¿dónde está la oficina de asesoramiento? | Hey, where's the counseling office? |
| Russian | 108 ms | Привет, где консультация? | Hey, where's the consult? |
| Armenian | 143 ms | Հեյ, որտեղի՞ց է խորհուրդը: | Hey, where's the advice? |

**Chat: directions** (60 characters): It is in Building 1 on the first floor, next to the library.

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 256 ms | Está en el Edificio 1 en el primer piso, junto a la biblioteca. | It's in Building 1 on the first floor, next to the library. |
| Russian | 305 ms | Он находится в здании 1 на первом этаже рядом с библиотекой. | He's in building 1 on the ground floor next to the library. |
| Armenian | 200 ms | Այն կառուցվել է առաջին հարկում, մյուս գրադարանում։ | It was built in the first floor, in the other library. |

**Chat: new student** (71 characters): I'm new here and I don't know anyone. Is there a club for new students?

| To | Time | Translation | Back into English |
| --- | --- | --- | --- |
| Spanish | 183 ms | Soy nuevo aquí y no conozco a nadie. ¿Hay un club para estudiantes nuevos? | I'm new here and I don't know anyone. Is there a club for new students? |
| Russian | 322 ms | Я здесь новенькая и никого не знаю. Есть ли клуб для новых студентов? | I'm new here and I don't know anyone. Is there a club for new students? |
| Armenian | 364 ms | Ես նոր եմ այստեղ, եւ ես չգիտեմ ինչ-որ մեկին: Կա՞ն արդյոք նոր ուսանողների համար: | I'm new here, and I don't know anybody. Is there any new students? |

## Conclusion

* **Speed and size: fine** for the planned server, with the translator capped at 2
  cores and 1 GB.
* **Spanish: good.** Small slips ("Older people" for seniors, "quotas" for dues).
* **Russian: usable with review.** Names and school words go wrong (UCLA became a
  made-up acronym, "seniors" a military rank).
* **Armenian: not usable.** Meanings are often wrong, and the model sometimes invents
  unrelated text (the volunteer announcement came back mentioning adultery). The
  models were trained mostly on other kinds of text and write Eastern Armenian only.

Before building translation, test a model with better Armenian that fits in about
1 GB (NLLB-200 600M, whose license is non-commercial, or M2M-100), or plan for more
server memory (8 GB allows MADLAD-400 or TranslateGemma 4B).
