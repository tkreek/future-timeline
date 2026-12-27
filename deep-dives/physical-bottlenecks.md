# Deep Dive: The Physical World Caps How Fast AI Can Feed on Itself

**Core idea.** AI self-improvement runs as two loops at very different speeds:

- **Inner loop (software): weeks to months.** Better models → better AI research → better algorithms, training methods, and code → better models. This can speed up a lot.
- **Outer loop (physical): years.** Better models → more demand for compute → chips, fabs, power, data centers, robots → more compute. This one is slowed by concrete, steel, turbines, permits, and skilled trades.

Recursion "rolls out" at the speed of the **slowest physical input**. Smart software doesn't pour concrete faster.

---

## Bottleneck table

Lead times are rough. "Can AI shorten it?" means how much AI could cut the lead time on its own, before robots can do the physical work at scale.

| Input | Rough lead time (2026) | Can AI shorten it? | Notes |
|---|---|---|---|
| Algorithms / training methods | Weeks–months | **High** | The only part that's really fast. Efficiency gains partly stand in for missing compute. |
| Data center building | 12–24 months (record about 4 months) | Medium | The fastest builds show it can be compressed. Power is usually the blocker, not the building. |
| GPUs / accelerators | Ordered 6–18 months ahead | Low–medium | AI helps design chips, but output is capped by fabs, packaging, and HBM memory. |
| HBM memory, advanced packaging | 1–2 years to expand | Low–medium | A recurring choke point. |
| Leading-edge fab | 3–5 years | Low | Paced by EUV lithography machines (a single supplier, ASML, making a few dozen a year). |
| Gas turbines | Multi-year backlog (new orders arriving around 2029–30) | Low | Only a handful of manufacturers, mostly sold out. |
| Large power transformers | 2–4 years | Low | Old supply chain, little spare capacity. |
| Grid connection | Years (long interconnect queues) | Medium | AI can speed studies and permitting paperwork, and squeeze more out of existing lines. |
| Transmission lines | 7–10+ years (US) | Low | Permitting and politics, not engineering. |
| Solar + batteries | 1–2 years | Medium | The fastest new power, but intermittent. |
| Nuclear | Restarts 2–4 years; new SMRs ~2030+ | Low | |
| Humanoid / general robots | Thousands per year → millions is a 2030s question | Medium | Needs actuators, motors, and rare-earth magnets, which China dominates. |
| Skilled trades (electricians, linemen, welders) | Years to train | Low | Wages for these trades become a sign the bottleneck is biting. |

---

## Implications

### 1. Compute for 2027 is mostly locked in already
The chips, power, and buildings coming online in 2027 were ordered and financed in 2024–2026. **Any recursion in 2027 is software-only, running on hardware that was already committed.** So the open question for 2027 is how much smarter AI gets on a roughly fixed compute budget, through algorithmic efficiency, better use of compute at inference time, and squeezing more out of existing chips.

### 2. When thinking is cheap, the bottleneck moves to physical things
This is Amdahl's law applied to the economy (also called Baumol's cost disease): output is limited by the slowest input. When thinking work is cheap and plentiful, **value moves to whoever owns the physical bottlenecks**: power, grid connections, turbines, transformers, copper, land with grid access, fabs, and skilled trades.
- Electricians may out-earn junior software engineers.
- Compute becomes rationed. It goes to the highest-value uses first, and prices stay high even as model costs fall.

### 3. Three nested loops, at three speeds
| Stage | Loop | Rough timing |
|---|---|---|
| 0 | **Software recursion** on fixed hardware | 2026–2028 |
| 1 | **AI speeds up physical design and planning**: chip design, fab yields, permitting, grid optimization, construction planning. Maybe 20–40% shorter lead times. | 2027–2030 |
| 2 | **AI plus robots partly automate building**: construction, factories, data centers | 2028–2032 |
| 3 | **Closed physical loop**: robots build robot factories, fabs, and power plants. The industrial base doubles much faster ("industrial explosion"). | 2030s (speculative) |

The real long-run question isn't when AI gets smart. It's **when the physical loop closes.**

### 4. This reshapes the US–China race
- **US advantages:** frontier models, capital, chip design, and access to TSMC and allied fabs.
- **China's advantages:** building speed. It adds far more power capacity each year than the US, mostly solar, and leads in batteries, robot supply chains, rare-earth magnets, and industrial robot installations.
- So the race is **US lead in thinking power vs. China's lead in building capacity.** The US wins if the inner loop matters most. China gains if the outer loop decides things.
- See [`us-economic-advantage.md`](us-economic-advantage.md). The physical bottleneck is the strongest counterforce to a lasting US lead.

### 5. Who benefits from the bottleneck
- Countries with cheap, abundant, fast-to-build energy: the Gulf states, possibly Nordic countries and Canada.
- The suppliers of the physical inputs: the turbine makers, ASML, TSMC, SK Hynix, transformer and electrical-equipment manufacturers, copper miners.
- Whoever **reforms permitting** first. In the US, policy may matter more here than technology.

---

## 2027 expectations
- `[likely]` Power, not chips, is the main reason AI buildouts are delayed.
- `[likely]` Gas generation built on-site at data centers, plus solar and batteries, are the fastest ways to add power.
- `[likely]` Algorithmic efficiency is the main way capability grows faster than compute.
- `[plausible]` US federal action to speed up permitting for energy and data centers in the name of AI competition.
- `[plausible]` Rental prices for compute (GPU-hours) rise or stay flat despite new supply, which would show demand outrunning physical buildout.
- `[wildcard]` A big efficiency breakthrough makes the physical bottleneck matter much less, and compute suddenly looks oversupplied.

## Signposts
- Turbine order backlogs; transformer lead times
- ASML EUV shipment numbers; TSMC capacity for advanced chip packaging (CoWoS)
- Annual power capacity added, US vs. China
- Production numbers for humanoid and industrial robots
- GPU-hour rental price trend
- Electrician and lineman wages; apprenticeship enrollment
- Gains in algorithmic efficiency (the same capability at lower compute)

## Open questions
- How far can recursion go on fixed hardware before it needs more compute?
- Which physical bottleneck binds first, and can AI-designed workarounds route around it (new cooling, new chip architectures, flexible loads)?
- How soon can robots do the work of building fabs, data centers, and power plants?
