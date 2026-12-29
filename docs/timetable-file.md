# Timetable file format

Staff can import a CSV file with one line for each day. The import fills in nothing. A blank cell means "not supplied", and visitors then see "not confirmed".

## Example

```csv
date,sunrise,fajr_adhan,fajr_iqamah,dhuhr_adhan,dhuhr_iqamah,jumuah_1_khutbah,jumuah_1_iqamah,jumuah_2_khutbah,jumuah_2_iqamah,asr_adhan,asr_iqamah,maghrib_adhan,maghrib_iqamah,isha_adhan,isha_iqamah
2027-07-09,04:50,03:10,04:00,,not held,13:15,13:30,14:15,14:30,17:30,18:30,21:30,21:35,22:45,23:00
2027-07-10,04:51,03:12,04:00,13:12,13:30,,,,,17:30,18:30,21:29,21:34,22:44,23:00
```

These times are invented.

## Columns

| Column                                           | Meaning                                                      |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `date`                                           | Required. Year, month, day: `2027-07-09`                     |
| `sunrise`                                        | Shown apart from the five prayers                            |
| `fajr_adhan`, `fajr_iqamah`                      | The same pattern for `dhuhr`, `asr`, `maghrib`, `isha`       |
| `jumuah_1_khutbah`, `jumuah_1_iqamah`            | Number each session from 1                                   |
| `eid_1_start`, `eid_1_khutbah`, `taraweeh_start` | Eid and Taraweeh have a start time, not an iqamah            |
| `jumuah_1_venue`                                 | A place, for any congregation                                |
| `occasion`                                       | `ramadan`, `eid_al_fitr` or `eid_al_adha`, confirmed locally |
| `hijri_label`                                    | The Hijri date your mosque has confirmed, as text            |

Write `not held` in a time cell if a congregation does not take place that day.

## Rules

- Use 24-hour times, such as `13:15`. An afternoon or evening service before 11:00 is refused, because `01:30` is usually a mistyped `13:30`.
- Each date may appear once. The check lists every missing date between the first and the last.
- A column name that the system does not know stops the import, so a spelling mistake cannot hide a column.
- A venue needs a time, or `not held`. A venue may have 80 characters and a Hijri label 60. Longer text is refused, never cut.
- One wrong line stops the whole file. Nothing is saved until every line passes.
- When the clocks go forward, a time inside the missing hour is refused.
- When the clocks go back, a time inside the repeated hour needs its offset: `01:30+01:00` for the first, `01:30+00:00` for the second.
- One file holds at most 400 days.

An import creates drafts. A different person must still compare them with the source and approve them.
