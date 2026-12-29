# 0004: Label Eid and Taraweeh as "prayer starts", not "iqamah"

**Status:** proposed. Each mosque's imam confirms it before launch.

**Question:** the blueprint asks for separate adhan, khutbah and iqamah times. Does that fit every congregation?

**Decision**

| Congregation       | Labels                 | Order checked         |
| ------------------ | ---------------------- | --------------------- |
| Five daily prayers | adhan, iqamah          | adhan before iqamah   |
| Jumu'ah            | adhan, khutbah, iqamah | khutbah before iqamah |
| Eid                | prayer starts, khutbah | prayer before khutbah |
| Taraweeh           | prayer starts          | after Isha            |

Eid has no adhan or iqamah field at all, so nobody can publish one by mistake. Only Jumu'ah and Eid take a khutbah time.

Isha or Taraweeh may start after midnight. That service names the evening it belongs to and must start before Fajr begins. If a day shows last night's Isha but not tonight's, the reviewer sees a warning.

**Basis to check with the imam:** Sahih Muslim [886](https://sunnah.com/muslim:886) and [887](https://sunnah.com/muslim:887). The site refuses automated reading, so this record gives the references and quotes nothing. Read them there before you confirm.

**What would change this:** a qualified local decision. The labels live in one file, `packages/domain/src/slots.ts`.
