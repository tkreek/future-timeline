# Deep Dive: "Build It at Home". What Can't the US Build by Itself?

**Premise.** A US that's ahead in AI doesn't sell intelligence abroad. It keeps it at home and uses AI to **re-industrialize locally**: its own chips, power, robots, and factories.

**Question.** What does that buildout still depend on from other countries, and how long would it take to replace each dependency?

> Shares and figures are approximate, from knowledge through mid-2026. Verify them before relying on them.

---

## Four tiers of dependency

### Tier 1: The US can build it, it's just slow and expensive
| Item | Status | Main constraint |
|---|---|---|
| Data centers | US leads the world | Power and grid connections |
| Gas power plants | GE Vernova is a US company | Turbines sold out for years; castings and forgings |
| Chip design | US dominates (Nvidia, AMD, Apple, Google, etc.) | None |
| Chipmaking equipment (most types) | Strong (Applied Materials, Lam, KLA) | Not the bottleneck except lithography |
| Leading-edge fabs | TSMC Arizona, Intel 18A, Samsung Taylor ramping up | Cost, skilled labor, years to ramp, and they rely on foreign inputs (below) |
| High-purity quartz | **US advantage** (Spruce Pine, NC) | — |
| Helium | **US advantage** | — |

### Tier 2: The US depends on **allies**, and replacing them would take 10+ years
| Item | Who makes it | Can the US replace it? |
|---|---|---|
| **EUV lithography** | ASML (Netherlands) is the *only* supplier, with Zeiss optics from Germany | Effectively no. Decades of accumulated know-how. The single most irreplaceable item. |
| Photoresists, specialty chemicals | Japan (JSR, TOK, Shin-Etsu), with a dominant share | Possible but slow, 5–10 years |
| Silicon wafers | Japan (Shin-Etsu, SUMCO), Taiwan (GlobalWafers, which has a Texas plant) | Partly underway |
| ABF substrate film (used in chip packaging) | Ajinomoto (Japan), a near-monopoly | Hard |
| **HBM memory** | SK Hynix, Samsung (Korea); Micron is US but fabs mostly abroad | Micron (Idaho, NY) and SK Hynix (Indiana) are building, around 2027–2030 |
| Advanced packaging (CoWoS) | Mostly TSMC in Taiwan | Amkor and TSMC Arizona are building it |
| **Leading-edge logic at volume** | TSMC Taiwan (~90% of the most advanced chips) | Partly, by about 2030, and still tied to the EUV and chemical inputs above |
| Large reactor forgings, HVDC cable | Japan, Korea, Europe | Slow |
| Machine tools, precision bearings, MLCC capacitors | Japan, Germany, Taiwan | Slow, and needs a whole industrial ecosystem |

### Tier 3: The US depends on **China**. This is the critical vulnerability.
| Item | China's rough share | Why it matters for AI and re-industrialization |
|---|---|---|
| **Rare-earth processing and magnets** | ~90% of processing and magnets; heavy rare earths (dysprosium, terbium) almost entirely Chinese | Every motor: robots, EVs, drones, turbines, data-center cooling. MP Materials (US) and Lynas (Australia) are scaling but far behind. |
| **Gallium, germanium** | ~98% of gallium, a majority of germanium. China already restricted exports to the US. | Power electronics, RF chips, optics, some chip processes |
| **Battery cells and materials** (graphite, lithium refining, cathodes) | ~75–90% across the chain | Grid storage for data centers, robots, everything mobile |
| **Solar** (polysilicon, wafers, cells) | ~80–95% | The fastest-to-build power source |
| Tungsten, antimony | Dominant | Chipmaking, defense |
| **Robot components** (harmonic reducers, servos, actuators, lidar) | China and Japan dominate; Chinese suppliers are much cheaper | Humanoid and industrial robot buildout |
| Refined copper | ~45% of global refining | Grid, data centers, motors. The US mines copper but lacks smelters. |
| PCBs, low-end electronics | Dominant (US ~4% of PCBs) | Everywhere |

### Tier 4: Constraints at home (not imports)
- **Skilled labor:** electricians, linemen, welders, fab technicians. TSMC Arizona had to bring in Taiwanese staff.
- **Large power transformers:** the US imports roughly 80% of them, and there's a single domestic producer of the special steel they need (grain-oriented electrical steel).
- **Nuclear fuel:** enrichment depended partly on Russia (with a ban phasing in by 2028). The HALEU fuel needed for advanced reactors has had almost no non-Russian supply. Centrus and Urenco USA are scaling.
- **Permitting and litigation:** environmental review (NEPA), interconnect queues, local opposition.
- **Construction costs:** among the highest in the world.
- **Tacit know-how:** a manufacturing ecosystem (the "industrial commons") lost to offshoring can't be rebuilt just by spending money.

---

## Key takeaways

1. **Full self-sufficiency ("Fortress America") isn't feasible this decade.** An **allied fortress** (US + Japan + Korea + Taiwan + Netherlands + Canada + Australia) *can* cover nearly everything, *except* China's grip on mineral processing, magnets, batteries, and solar.
2. **So the US still has to trade, at least with allies.** Even without exporting AI to the world, it needs ASML, Japanese chemicals, and Korean memory. **Access to AI and compute becomes the currency** for buying those inputs. "No exports" in practice means *selective* exports to the bloc.
3. **China's countermove to a US AI lead is materials, not models.** Cut off rare earths, gallium, magnets, and battery materials, and the US physical buildout (robots, motors, grid storage) slows. China tested this lever in 2025.
4. **The four single points of failure:** Taiwan (TSMC), ASML (EUV), China (rare earths and magnets), and transformers / grid steel.
5. **AI can help route around some dependencies:**
   - Materials substitution: motors without rare earths, iron-nitride magnets, sodium-ion batteries instead of lithium
   - Faster mineral exploration (AI-driven prospecting)
   - Process engineering to speed up new fabs and refineries
   - Robots partly offsetting the skilled-labor shortage

   That ties back to [physical bottlenecks](physical-bottlenecks.md): the recursion has to go through *materials science* and *robotics* before it can go through factories.

## Rough timelines to independence (if the US goes all in)
| Dependency | Ally-only supply | US-only supply |
|---|---|---|
| Rare earths and magnets (ex-China) | ~5–7 years | ~7–10 years |
| Gallium / germanium | ~3–5 years | ~5 years |
| Battery chain (ex-China) | ~5–8 years | ~8–10+ years |
| Leading-edge logic (ex-Taiwan) | ~5 years (Japan, Korea, US) | ~5–8 years, still needing ASML |
| EUV lithography | Already allied | 15+ years, probably never economical |
| Transformers / grid steel | ~3–5 years | ~5 years |
| HALEU nuclear fuel | ~3–5 years | ~5 years |

---

## 2027 expectations
- `[likely]` The US is near *peak dependency* in 2027: reshoring projects are still under construction and not yet producing at scale.
- `[likely]` Government equity stakes, price floors, and offtake deals in critical minerals grow, following the 2025 MP Materials deal.
- `[plausible]` China tightens rare-earth or magnet export controls again in response to US chip restrictions.
- `[plausible]` "Allied AI bloc" arrangements formalize: access to compute traded for supply-chain commitments.
- `[wildcard]` A crisis over Taiwan, at which point everything else in this file becomes urgent.

## Signposts
- China's export-control announcements (rare earths, gallium, graphite, magnet technology)
- MP Materials and Lynas magnet output; new heavy-rare-earth separation plants
- TSMC Arizona node and yield milestones; progress on Intel 18A and 14A
- Transformer lead times; grain-oriented steel capacity announcements
- Centrus and Urenco HALEU output
- Allied deals that tie access to compute to supply-chain commitments

## Open questions
- Can AI-driven materials science remove the rare-earth dependency faster than new mines can?
- Is an allied bloc stable, or do Japan and Korea hedge toward China?
- How much does building at home raise costs, and does that eat into the AI productivity lead?
