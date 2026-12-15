# Labyrinth — Game Design Specification

**Version:** 0.3  
**Status:** Ready for prototype development  
**Genre:** Maze defense, autonomous strategy  
**Platform:** Mobile and desktop web, installable PWA

> Perfection is achieved, not when there is nothing left to add, but when there is nothing left to take away.

---

## 1. Vision

Labyrinth is a minimalist strategy game in which the player constructs a maze to help a small force of autonomous agents defeat a numerically superior enemy.

The enemy continuously produces agents. The player begins each battle with a finite number.

Friendly agents know their labyrinth, can operate friendly gates, and can retreat into their home to recover. Enemies must discover the labyrinth through exploration, observation, and destruction.

To win, friendly agents must venture outside their labyrinth and capture the enemy base before their own home is captured.

The player does not command individual agents. Instead, the player designs the environment in which they operate.

The labyrinth is a force multiplier.

**The maze is the weapon.**

## 2. Design principles

### 2.1. Simple rules, complex consequences

The player should understand the game within a minute and continue discovering interesting strategies after hours of play.

Complexity should arise from interactions between simple rules, not from a large number of independently managed systems.

### 2.2. Architecture over management

The player is an architect, not a general, economist, or administrator.

Success should depend primarily on what the player builds, rather than how quickly they issue commands.

### 2.3. Natural incentives

The game should not artificially require players to build mazes.

Instead, the rules should make effective labyrinth architecture naturally advantageous.

Fortresses, open fields, spirals, corridors, and interconnected rooms are all legitimate designs.

### 2.4. Asymmetry over numerical bonuses

Friendly agents should not need arbitrary combat advantages.

Their advantages are:

- Knowledge.
- Mobility.
- Recovery.
- Architecture.

Enemies have the advantage of continuous reinforcement.

### 2.5. Intelligence over statistics

Increasing difficulty should primarily come from more sophisticated adversary behavior rather than progressively larger health pools and damage numbers.

### 2.6. Beautiful even when idle

Watching the simulation should be intrinsically enjoyable.

### 2.7. Subtraction before addition

Before introducing a new mechanic, determine whether the desired behavior can emerge from existing rules.

Every new player-facing mechanic must justify its existence.

## 3. The game in its simplest form

### Four things the player can place

- Walls.
- Gates.
- Traps.
- Home.

### Three fundamental asymmetries

- Friendly agents are finite; enemies continuously replenish.
- Friendly agents know the labyrinth; enemies must discover it.
- Friendly agents can operate gates; enemies must breach them or pass through while they are open.

### Two objectives

- Protect your home.
- Capture the enemy base.

### One primary action

**Start Battle.**

Everything else emerges from the simulation.

## 4. Core gameplay loop

### Build

The player constructs or modifies a labyrinth within a designated buildable area.

The player chooses where to place their home.

Time is paused during construction.

### Battle

The enemy base activates and begins producing agents.

Friendly agents emerge from their home.

Both sides act autonomously, attempting to capture the opposing base while protecting their own.

The player watches the battle unfold.

### Resolve

The battle ends when either side captures the opposing base, all friendly agents are incapacitated, or the time limit expires.

### Refine

The player identifies weaknesses in the labyrinth and modifies its architecture.

Victory unlocks a more challenging opponent.

Defeat allows the player to redesign and retry.

The labyrinth persists between battles.

**Build → Observe → Understand → Redesign**

## 5. The game board

The game takes place on a two-dimensional square grid viewed from directly above.

The board contains:

- A designated player construction area.
- Open territory outside the construction area.
- The friendly home.
- An external enemy base.

### 5.1. Initial dimensions

Illustrative prototype dimensions:

| Area | Dimensions |
|---|---|
| Entire board | 15 × 15 |
| Player construction area | 11 × 11 |

The board should be compact enough to remain readable on a mobile screen.

Exact dimensions are subject to playtesting.

The enemy base always occupies a square outside the player's construction area.

### 5.2. Squares and edges

Squares represent usable space.

Edges represent barriers between adjacent squares.

| Element | Occupies |
|---|---|
| Wall | Edge |
| Gate | Edge |
| Trap | Square |
| Agent | Square |
| Home | Square, with an interior |
| Enemy base | Square, with a spawning interior |

Walls and gates do not consume floor space.

Each square has up to four orthogonal connections to neighboring squares.

Movement, combat, and navigation operate through these connections.

There is no diagonal movement or combat in the initial implementation.

### 5.3. Physical occupancy

Ordinarily, each square may contain at most one agent.

Agents cannot pass through walls, closed hostile gates, or occupied squares.

Friendly position exchanges are permitted under defined conditions to prevent trivial congestion deadlocks.

Bases are special structures that may contain agents internally without occupying additional exterior squares.

## 6. Construction

### 6.1. Walls

Walls:

- Block movement.
- Block direct combat.
- Obstruct visibility.
- Are destructible.
- Are relatively durable.

Both factions must navigate around intact walls.

Enemies may attempt to destroy walls when they cannot discover an acceptable route or when breaching appears more advantageous than navigating around them.

Destroyed walls become open edges for the remainder of the battle.

### 6.2. Gates

Gates behave like walls, with several important differences:

- Friendly agents can open them.
- Friendly agents can pass through them.
- Gates automatically close after passage.
- Enemies can pass through open gates.
- Gates are substantially easier to destroy than walls.

Opening and closing are not instantaneous.

A gate simultaneously provides a friendly mobility advantage and a potential vulnerability.

Effective labyrinths use gates to connect otherwise separated corridors, facilitate retreat, and enable rapid redeployment.

### 6.3. Gate state

A gate has four possible states:

- Closed.
- Opening.
- Open.
- Destroyed.

A closed gate blocks passage.

An opening gate becomes traversable only when its opening interval completes.

An open gate permits passage by either faction.

A destroyed gate permanently behaves as an open edge until the next battle.

### 6.4. Gate timing and tailgating

When a friendly agent requests passage:

1. The gate begins opening.
2. The agent crosses once the gate is open.
3. A closing deadline is established after friendly passage.
4. The gate closes when the deadline arrives and no crossing remains in progress.

Enemies may begin crossing while the gate is open.

An agent that has already begun crossing must be allowed to finish.

However, enemy passage does not reset the closing deadline.

If the closing deadline arrives while a crossing is underway, the gate waits for that crossing to complete but admits no additional crossings unless a friendly agent legitimately requests passage.

When gate closure and a new movement attempt occur on the same simulation tick, closure takes precedence.

This creates predictable tailgating behavior without ambiguous timing.

### 6.5. Traps

The intended game contains one initial trap type.

A trap:

- Occupies one square.
- Activates when an enemy enters.
- Inflicts damage.
- Resets after a cooldown.
- Does not affect friendly agents.

Traps should reward architectural placement rather than replace the need for effective architecture.

Traps are deferred until the walls-and-gates prototype demonstrates enjoyable gameplay.

No additional trap types are specified for v0.3.

### 6.6. Construction allowance

The player has a fixed construction allowance for each level.

Structures consume allowance while placed.

There is no currency, inventory, material gathering, or resource production.

Initial relative costs:

| Structure | Allowance cost |
|---|---:|
| Wall | 1 |
| Gate | 1 |
| Trap | 2 |
| Home | Required; free |

Walls and gates intentionally cost the same initially.

The disadvantage of gates should arise from their lower durability and vulnerability during passage, rather than from an arbitrary additional cost.

Removing a structure restores its allowance.

All structures may be freely rearranged between battles.

The allowance may increase across levels, but persistent economic accumulation is not part of the game.

### 6.7. Structural restoration

Between battles:

- Destroyed walls and gates are restored.
- Damaged structures recover their full durability.
- Traps reset.
- Friendly agents are replenished.
- The enemy base resets.

Players retain their architectural design, not damage or depletion from previous battles.

## 7. Home

The home replaces the flag from previous versions.

It is a single structure occupying one square, with an interior capable of containing multiple friendly agents.

The home serves four purposes:

- Initial deployment location.
- Recovery location.
- Shelter.
- Objective that enemies must capture.

### 7.1. Placement

The player may place the home anywhere within the buildable area.

It cannot share a square with a trap.

It can be relocated freely between battles but never during battle.

The home has no fixed orientation or predefined entrance.

Any accessible orthogonal edge may serve as an entrance or exit.

### 7.2. Interior

All friendly agents begin each battle inside the home.

Agents inside the home:

- Do not occupy individual board squares.
- Cannot directly participate in combat.
- Cannot be attacked individually.
- Recover health simultaneously.
- Can emerge through accessible adjacent squares.

The home has unlimited friendly occupancy for the purposes of the initial game.

There is no capacity management or upgrade system.

### 7.3. Entry and exit

Agents enter and leave the home through adjacent squares.

Normal movement and barrier rules apply.

An intact wall prevents entry and exit.

A friendly gate can be operated normally.

An agent can enter the home even when other friendly agents are inside.

An agent can exit only when the destination square is available.

The home's internal occupancy does not eliminate congestion in surrounding corridors.

### 7.4. Recovery

All friendly agents inside the home recover health at the same rate.

There are no beds, medical supplies, healing queues, recovery radii, or additional healing structures.

An injured agent autonomously returns home, recovers, and reenters the battle when ready.

An agent cannot recover while outside the home.

### 7.5. Hostile occupation

An enemy may occupy the home's exterior square after reaching it through a traversable edge.

Hostile occupation:

- Suspends recovery for all agents inside.
- Prevents additional friendly agents from entering.
- Begins the capture process if uncontested.

Friendly agents already inside may still exit directly into accessible, unoccupied adjacent squares to contest the capture.

Agents inside do not themselves contest capture.

If the enemy successfully captures the home, the battle ends immediately regardless of how many agents remain inside.

The home is therefore not an invulnerable refuge.

### 7.6. Architectural significance

The home's recovery capacity is not a bottleneck.

Its accessibility is.

A home surrounded by walls and one gate may be well protected but difficult to reinforce or evacuate.

A home connected to several corridors enables faster deployment and defensive rotation but presents additional routes for enemies to exploit.

The player is designing circulation, not managing healing capacity.

## 8. Why build a labyrinth?

The game does not prohibit sealed fortresses.

A player may completely surround their home with walls.

However, a force that cannot leave its home cannot capture the enemy base.

Victory requires operational freedom.

| Architecture | Consequence |
|---|---|
| Sealed fortress | Prevents offensive action. |
| Single-gate fortress | Concentrates movement through a predictable bottleneck. |
| Serpentine corridor | Delays enemies but may also delay friendly agents. |
| Gate-connected corridors | Enable asymmetric mobility. |
| Narrow passages | Limit the enemy's numerical advantage. |
| Interconnected loops | Support flanking and retreat. |
| Multiple exits | Improve deployment flexibility but increase exposure. |
| Layered defenses | Allow continued operation after structural breaches. |

The ideal labyrinth is not necessarily the longest or most complicated maze.

It is the architecture that allows friendly agents to operate most effectively under sustained enemy pressure.

**A good labyrinth is siege-resistant, not merely impenetrable.**

## 9. Friendly agents

### 9.1. Finite force

The player begins each battle with a fixed number of friendly agents.

Initial prototype: eight.

No new friendly agents are produced during battle.

Agents that reach zero health are removed for the remainder of the battle.

Friendly agents are restored between battles.

There is no persistent character progression.

### 9.2. Universal capabilities

All friendly agents initially have identical capabilities.

There are no dedicated:

- Soldiers.
- Workers.
- Scouts.
- Healers.
- Commanders.

Any agent may defend, attack, assist, retreat, or recover.

Roles emerge from circumstances.

### 9.3. Knowledge

Friendly agents possess complete knowledge of their own labyrinth, including:

- Walls.
- Gates.
- Traps.
- Open passages.
- The home location.
- Structural destruction.

Friendly agents also know the enemy base location.

They do not automatically know the positions or intentions of every enemy.

Threat awareness comes from observation and shared friendly information.

### 9.4. Individual behavior

An agent may:

- Advance toward the enemy base.
- Defend its home.
- Engage an enemy.
- Assist an ally.
- Retreat.
- Recover.
- Assemble with other friendly agents.

These are temporary intentions, not player-assigned roles.

### 9.5. Self-preservation

Friendly agents should attempt to survive.

An injured agent retreats when its health falls below a threshold, provided a retreat route exists.

An overwhelmed agent may fall back or seek nearby support.

Agents may disengage from combat without requiring permission from the player.

A cornered agent may be forced to continue fighting.

### 9.6. Recovery hysteresis

Agents that retreat should recover substantially before reentering combat.

Illustrative thresholds:

- Begin retreating at 30% health.
- Resume normal activity at 90% health.

Separate retreat and recovery thresholds prevent agents from repeatedly switching between attacking and retreating.

### 9.7. Defensive rotation

A well-designed labyrinth should naturally allow injured agents to retreat while healthy agents replace them.

This behavior emerges from:

- Self-preservation.
- Friendly gate access.
- Home recovery.
- Assistance between agents.
- Efficient navigation.

The player does not explicitly configure defensive rotation.

## 10. Collective friendly behavior

Individual competence is insufficient if friendly agents repeatedly advance into enemy territory alone.

The friendly team needs a minimal form of coordination.

### 10.1. Shared intent

The friendly team has one shared strategic intent:

- **Defend:** Protect the home and contain immediate threats.
- **Muster:** Assemble available agents for an offensive.
- **Advance:** Commit to capturing the enemy base.

This is an internal simulation mechanism.

The player does not select these states or issue corresponding orders.

### 10.2. Defend

When the home is threatened, available agents prioritize defense.

Injured agents continue retreating when possible.

Once immediate threats are sufficiently contained, the team may prepare an offensive.

The team need not eliminate every enemy before doing so.

### 10.3. Muster

Healthy, available agents attempt to gather into a reasonably connected group.

The initial target is four agents from a full eight-agent force.

The target decreases as the number of surviving agents decreases.

An illustrative rule is:

`musterTarget = min(4, ceil(survivingAgents / 2))`

The muster should not wait indefinitely for agents that are trapped, recovering, or unable to reach the group.

If a group is already sufficiently close together, the advance may begin immediately.

No explicit squad entities or formation system are required.

### 10.4. Advance

Once enough healthy agents are assembled and the home is not under immediate threat, the group commits to advancing toward the enemy base.

Agents continue to make individual combat and retreat decisions.

The group should avoid spreading so far apart that its members arrive individually and are defeated in isolation.

The team should not abandon an offensive merely because another enemy has spawned.

### 10.5. Commitment and interruption

An offensive continues until:

- The enemy base is captured.
- The home faces a credible immediate threat.
- The offensive group becomes too depleted to continue effectively.

Commitment should persist long enough to prevent repeated oscillation between advancing and retreating.

The exact thresholds are implementation parameters, not additional game mechanics.

### 10.6. Coordination constraints

Friendly coordination may use:

- Friendly agent positions.
- Friendly health and intentions.
- The known labyrinth.
- Recently observed enemy positions.

It must not depend on hidden enemy positions or perfect knowledge of future events.

The objective is competent coordination, not optimal play.

## 11. Enemy agents

### 11.1. Continuous reinforcement

The enemy base continuously generates new agents.

The enemy has an effectively unlimited reserve but a finite production rate.

Initial prototype interval: one agent every ten seconds.

Unlike the friendly force, enemy losses do not permanently reduce its available reserve.

### 11.2. Enemy base interior

New enemy agents emerge from their base into accessible adjacent squares.

They cannot stack on occupied exterior squares.

If no exit is available when production completes, one agent may remain pending until an exit becomes available.

Further production pauses while that pending agent cannot deploy.

There is no unlimited internal reinforcement backlog.

Enemy agents do not retreat into their base to recover in the initial implementation.

### 11.3. Knowledge

Enemies begin with incomplete knowledge of the labyrinth.

They know the location of their own base and the general direction of the friendly home.

They do not know:

- The maze layout.
- Hidden passages.
- Friendly gate locations.
- Unobserved traps.
- Unobserved friendly agent positions.

Enemy knowledge is acquired through exploration and observation.

### 11.4. Basic behavior

Enemies may:

- Explore.
- Navigate toward the home.
- Fight nearby friendly agents.
- Breach walls or gates.
- Return to defend their base.
- Pursue friendly agents.

Enemy agents use the same underlying movement and combat primitives as friendly agents.

Their behavior may be less or more sophisticated depending on the level.

### 11.5. Increasing sophistication

Successive opponents introduce additional capabilities.

| Capability | Behavior |
|---|---|
| Exploration | Searches for navigable passages. |
| Directional pursuit | Favors the general direction of the home. |
| Memory | Remembers explored routes and dead ends. |
| Breaching | Evaluates structural shortcuts. |
| Following | Pursues observed friendly agents. |
| Inference | Recognizes retreat and reinforcement patterns. |
| Communication | Shares discovered information. |
| Coordination | Balances offense, defense, and blockades. |

These are capabilities within a common agent model, not separate unit classes.

## 12. Information erosion

Friendly agents begin with a significant information advantage.

That advantage gradually diminishes as enemies discover the labyrinth.

### 12.1. Following

A sufficiently sophisticated enemy may deliberately follow a visible friendly agent rather than continue independent exploration.

Following can reveal:

- Previously unknown passages.
- Friendly shortcuts.
- Gate locations.
- Routes toward the home.
- Common retreat routes.

The enemy must physically observe the friendly agent and the resulting discoveries.

It does not receive access to the friendly agent's intended route or complete map.

### 12.2. Tailgating

An enemy pursuing a friendly agent may attempt to pass through a gate while it remains open.

If successful, the enemy gains access to a route that would otherwise require breaching.

If unsuccessful, it still learns that the gate exists.

### 12.3. Sharing knowledge

More advanced enemies may share discovered passages, gate locations, and hazards with allies.

Shared information must originate from an actual observation made by at least one enemy.

### 12.4. Strategic implications

Frequently used friendly routes become increasingly exposed.

Defensive advantages may erode over the course of a battle.

A labyrinth that initially performs exceptionally well may become vulnerable after prolonged use.

**Using the labyrinth reveals the labyrinth.**

This creates natural pressure to transition from defense to offense.

## 13. Navigation

### 13.1. Physical map

The simulation maintains the actual world state.

This includes:

- Structures.
- Gate states.
- Structural damage.
- Traps.
- Bases.
- Agents.
- Occupancy.

### 13.2. Perceived maps

Enemies maintain partial representations of the world.

Their knowledge may include:

- Observed traversable edges.
- Observed barriers.
- Previously explored squares.
- Known hazards.
- Last observed agent positions.

Knowledge may become outdated when structures are destroyed or gate states change.

### 13.3. Friendly pathfinding

Friendly agents use weighted graph search over the complete labyrinth.

Navigation should account for:

- Distance.
- Gate traversal delays.
- Known threats.
- Occupancy and congestion.
- Current objectives.

### 13.4. Enemy pathfinding

Enemies use weighted graph search over discovered territory, combined with exploration of unknown frontiers.

An enemy may choose to:

- Follow a known route.
- Explore an unknown edge.
- Pursue an observed friendly agent.
- Breach a structure.

Illustrative relative route costs:

| Action | Relative cost |
|---|---:|
| Traverse open edge | 1 |
| Traverse friendly gate | 1.5 |
| Breach enemy gate | 12 |
| Breach wall | 60 |

These values initially approximate the relative time required by the physical simulation. They may be adjusted to reflect uncertainty and danger.

An enemy may prefer an uncertain open route over an expensive breach.

However, repeated exploration failures should make breaching increasingly attractive.

Enemy navigation must never secretly consult undiscovered portions of the actual map.

### 13.5. Congestion

Agents must account for occupied squares and temporary movement reservations.

Friendly agents may exchange adjacent positions when both intend to move past one another.

An exchange:

- Requires a traversable connecting edge.
- Requires both agents to belong to the same faction.
- Occurs atomically.
- Cannot pass through an intact wall.
- Requires a friendly gate to open normally if a gate separates the agents.

Opposing agents cannot exchange positions.

Friendly exchanges prevent trivial movement deadlocks while retaining the architectural consequences of limited corridor capacity.

### 13.6. Replanning

Agents replan when:

- Their intended route becomes blocked.
- A relevant structure is destroyed.
- Their objective changes.
- New information becomes available.
- A route remains congested.

Agents should not recompute every decision on every simulation tick unnecessarily.

## 14. Combat

Combat is automatic, deterministic, and spatial.

### 14.1. Basic encounter

Opposing agents can engage when occupying orthogonally adjacent squares connected by an open edge.

Closed gates and walls prevent direct combat across their edges.

An agent may attack one eligible opponent at a time.

Both factions initially use identical damage and attack intervals.

### 14.2. Damage

Combat reduces health.

When health reaches zero, the agent is incapacitated and removed from the board.

There are no:

- Weapons.
- Armor.
- Critical hits.
- Random damage rolls.
- Special attacks.
- Ranged attacks.

The environment should determine combat effectiveness.

### 14.3. Simultaneous attacks

Attacks scheduled for the same simulation tick are resolved simultaneously.

An agent cannot avoid an otherwise valid simultaneous attack merely because its own attack is processed first.

This prevents arbitrary entity ordering from creating combat advantages.

### 14.4. Geometry

Physical occupancy makes the shape of the labyrinth strategically important.

In open territory, numerous agents can converge on an isolated opponent.

In a one-square-wide corridor, only the frontmost agents can directly engage.

At an intersection, agents may approach from multiple directions.

Gates enable defenders to retreat, flank, and reposition.

There are no explicit bonuses for particular formations.

### 14.5. Breaching

Enemies can attack adjacent walls and closed gates.

Structural damage initially uses the same damage amount and attack interval as ordinary combat.

A wall or gate is destroyed when its durability reaches zero.

Multiple enemies may contribute to destruction when physically positioned to attack the same structure.

Friendly agents do not destroy their own structures in the initial implementation.

### 14.6. No stamina

There is no separate stamina, hunger, fatigue, or morale system.

The relevant costs of traveling through a labyrinth are:

- Time.
- Exposure.
- Lost opportunities.
- Separation from allies.
- Delayed recovery.
- Continued enemy reinforcement.

These mechanisms should be sufficient before considering another agent attribute.

## 15. Capturing bases

Both sides capture the opposing base by occupying its exterior square.

There is no destructible base health bar.

There is no physical flag to carry or extract.

### 15.1. Capture conditions

Capture requires continuous, uncontested hostile occupation for a fixed duration.

Initial duration: five seconds.

A base is contested if a defending agent occupies an orthogonally adjacent square and can directly attack the occupying enemy across the connecting edge.

Walls and closed gates prevent contestation across their edges.

An agent's attack cooldown does not prevent it from contesting an otherwise reachable enemy.

Agents inside a base do not contest capture.

### 15.2. Capture progress

Capture progress:

- Increases during uncontested hostile occupation.
- Resets immediately when contested.
- Resets when hostile occupation is interrupted.

The occupying agent need not be actively attacking the base.

Capture progress is clearly visible to the player.

### 15.3. Occupation effects

Hostile occupation of the friendly home suspends healing.

Hostile occupation of the enemy base suspends production and deployment.

These effects apply even when the capture itself is contested.

Existing enemy agents may return to defend their base.

### 15.4. Victory

The friendly force captures the enemy base.

### 15.5. Defeat

Any of the following occurs:

- The enemy captures the friendly home.
- All friendly agents are incapacitated.
- The battle time limit expires without friendly victory.

If both bases complete capture on the same simulation tick, the battle is a draw and may be retried.

## 16. Battle dynamics

An effective labyrinth might produce the following sequence:

1. Friendly agents emerge from their home.
2. Enemies begin advancing toward the labyrinth.
3. Friendly agents intercept enemies in narrow corridors.
4. Injured agents retreat through friendly gates.
5. Healthy agents replace them.
6. Enemies become separated across different passages.
7. Friendly agents establish a local advantage.
8. A healthy group assembles and advances outside.
9. The group reaches the enemy base.
10. Friendly agents capture the base before their home falls.

A different layout might produce another sequence:

1. Enemies follow an injured friendly agent.
2. They discover an important gate.
3. Several enemies breach the gate.
4. The labyrinth's defensive separation collapses.
5. Friendly agents struggle to reach their home.
6. The offensive group returns to defend.
7. Enemy reinforcements overwhelm the remaining force.
8. The home is captured.

Neither sequence is scripted.

Both should emerge from the same rules.

## 17. Levels and progression

The game consists of discrete battles against increasingly capable opponents.

Each level defines:

- Construction allowance.
- Friendly force size.
- Enemy base location.
- Enemy production interval.
- Enemy behavioral capabilities.
- Battle time limit.

Illustrative progression:

| Level | Primary challenge |
|---|---|
| 1 | Simple enemy exploration. |
| 2 | Enemy memory. |
| 3 | Faster enemy reinforcement. |
| 4 | More intelligent breaching. |
| 5 | Following friendly agents. |
| 6 | Shared enemy knowledge. |
| 7 | Exit blockades. |
| 8 | Coordinated attack and defense. |
| 9 | A different enemy approach direction. |
| 10 | Combined advanced capabilities. |

Progression does not require new buildings, abilities, currencies, or unit types.

Different opponents should challenge different architectural strategies.

## 18. Time and stalemates

Battles occur in real time but are independent of rendering speed.

The initial time limit is four minutes of simulated time.

A time limit is necessary because continuous enemy reinforcement alone does not guarantee that an equilibrium will resolve.

A player cannot win merely by remaining protected until the timer expires.

The time limit should feel generous rather than dominant.

### Simulation controls

- Pause.
- Resume.
- Normal speed.
- Double speed.
- Quadruple speed.
- Restart battle.

Construction is disabled during battle, including while paused.

Restarting restores the exact initial battle configuration.

An unsuccessful battle carries no permanent economic or character penalty.

## 19. Player experience

### 19.1. Construction interface

The construction interface contains four tools:

- Wall.
- Gate.
- Trap.
- Home.

An erase function and undo/redo support editing.

The player can draw walls by dragging along grid edges.

Existing walls may be converted into gates.

The home can be selected and relocated.

The interface displays the remaining construction allowance.

The primary action is **Start Battle**.

### 19.2. Battle interface

During battle, the interface becomes primarily observational.

The player can watch, pause, accelerate, inspect, or restart.

There is no:

- Unit selection for commanding.
- Manual targeting.
- Strategic stance slider.
- Muster button.
- Manual gate operation.
- Active construction.

The player designs the conditions for success before the battle begins.

### 19.3. Results

The result screen should be minimal.

It displays:

- Victory, defeat, or draw.
- Battle duration.
- Friendly agents surviving.
- Enemies defeated.

The player can return immediately to construction and try again.

## 20. Readability and visual direction

Labyrinth should be beautiful despite its simplicity.

The visual character should evoke an elegant architectural model, a miniature garden, or a carefully designed abstract board game.

### 20.1. Visual principles

- Direct top-down perspective.
- Restrained colors.
- Clean geometric walls.
- Distinct but understated gates.
- Smooth agent movement.
- Subtle shadows.
- Minimal interface chrome.
- Gentle environmental detail.

The grid should be visible enough to support construction but not dominate the finished maze.

### 20.2. Agents

Agents may be small circles, abstract creatures, or simple miniature figures.

Their motion and behavior should provide personality.

Friendly and enemy agents must be distinguishable through both color and shape or another non-color cue.

Injured agents should be recognizable without requiring inspection.

Health indicators should appear only when useful.

### 20.3. Home

The home should feel recognizable, safe, and worth protecting.

It may resemble a small house with a simple roof and warm interior lighting.

A compact occupancy indicator may communicate how many agents are inside.

Recovery can be conveyed through subtle visual activity rather than health bars for every occupant.

The enemy base may use the same visual language with a contrasting faction identity.

### 20.4. Gates and damage

Gates visibly open and close.

Walls and gates visibly deteriorate as they sustain damage.

Destruction should be satisfying but not visually overwhelming.

### 20.5. Capture

A restrained progress indicator appears around a base during hostile occupation.

The player should immediately recognize when the home is threatened or the enemy base is close to being captured.

### 20.6. Information density

Avoid:

- Floating damage numbers.
- Persistent labels on every agent.
- Large interface panels.
- Elaborate combat effects.
- Unnecessary statistics.

The board itself should communicate most of the game's state.

## 21. Audio direction

The audio should reinforce the contrast between contemplative construction and suspenseful battle.

Potential sounds:

- Soft construction placement.
- Gate opening and closing.
- Gentle footsteps.
- Subtle combat impacts.
- Structural cracking.
- Home recovery ambience.
- Capture warnings.
- Victory and defeat.

Music may respond to the intensity of the battle.

Audio must not be necessary to understand gameplay.

## 22. Inspection and diagnostics

Players should understand why their labyrinth works or fails.

Optional inspection reveals an agent's current intention.

Examples:

- Returning home to recover.
- Assembling with allies.
- Advancing toward the enemy base.
- Exploring an unknown passage.
- Following a friendly agent.
- Breaching a gate.

These explanations reflect actual simulation decisions.

Later diagnostic overlays may display:

- Movement heatmaps.
- Frequently used gates.
- Structural breaches.
- Enemy-discovered territory.
- Friendly retreat routes.
- Offensive assembly and movement.

These are optional tools for understanding the simulation, not additional gameplay systems.

## 23. Technical architecture

### 23.1. Platform

A browser-based Progressive Web App.

Requirements:

- Mobile and desktop support.
- Offline single-player gameplay.
- Touch-first construction.
- Mouse and keyboard compatibility.
- Automatic local persistence.

### 23.2. Suggested technology

| Layer | Technology |
|---|---|
| Language | TypeScript |
| Simulation | Framework-independent TypeScript |
| Rendering | Canvas 2D |
| Interface | Lightweight web UI |
| Persistence | IndexedDB |
| Offline support | Service worker |
| Randomness | Seeded pseudorandom generator |

No language models, machine learning, remote AI services, or multiplayer infrastructure are required.

### 23.3. Simulation independence

The simulation engine must run without a browser, rendering context, or UI framework.

It must support:

- Fixed simulation time steps.
- Deterministic execution.
- Headless simulation.
- Serializable state.
- Event logging.
- Replay.
- Pause and accelerated execution.
- Automated scenario testing.

Rendering interpolates between simulation states and must not influence battle outcomes.

### 23.4. World representation

The world consists primarily of:

- Squares.
- Shared edges.
- Structures.
- Bases.
- Agents.
- Perceived maps.
- A friendly collective intent.
- A simulation clock.

Each physical edge has one authoritative state shared by its adjacent squares.

Agents inside bases have an interior location rather than a normal exterior square coordinate.

### 23.5. Deterministic event resolution

The simulation must define a stable order for events occurring on the same tick.

A proposed initial resolution sequence:

1. Complete previously scheduled movement and gate-opening actions.
2. Apply scheduled gate closures and mark closing gates unavailable for new crossings.
3. Resolve simultaneously scheduled combat and structural damage.
4. Remove incapacitated agents and destroyed structures.
5. Update base occupation, capture progress, recovery, and enemy production.
6. Resolve victory, defeat, draw, or timeout.
7. Update observations and agent intentions.
8. Reserve and initiate new movement or other actions.

A completed capture on the final allowed tick takes precedence over timeout.

Movement reservations prevent conflicting claims on the same destination.

Equivalent movement requests require a stable deterministic arbitration rule.

Arbitration should avoid permanently favoring agents with lower identifiers or one particular faction.

### 23.6. Time representation

An initial simulation step of 100 milliseconds is sufficient for prototype timings.

All durations are represented as integer simulation ticks.

Floating-point wall-clock time does not determine simulation outcomes.

### 23.7. Reproducibility

A battle is reproducible from:

- Initial maze configuration.
- Level configuration.
- Simulation version.
- Random seed.

Identical inputs must produce identical outcomes and event traces.

Determinism enables debugging, replay, automated balance testing, and eventually shareable maze challenges.

## 24. Initial balance parameters

All values are hypotheses for experimentation.

| Parameter | Initial value |
|---|---:|
| Board | 15 × 15 |
| Construction area | 11 × 11 |
| Construction allowance | 40 |
| Friendly agents | 8 |
| Initial enemies | 0 |
| Enemy production interval | 10 seconds |
| First enemy spawn | 10 seconds |
| Agent health | 100 |
| Attack damage | 10 |
| Attack interval | 1 second |
| Movement per square | 0.5 seconds |
| Retreat threshold | 30 health |
| Recovery completion | 90 health |
| Home healing | 10 health/second per occupant |
| Wall durability | 300 |
| Gate durability | 60 |
| Gate opening time | 0.3 seconds |
| Gate closing delay | 0.5 seconds |
| Base capture duration | 5 seconds |
| Battle time limit | 240 seconds |
| Simulation tick | 0.1 seconds |

### 24.1. Initial combat throughput

At ten damage per second, an uninterrupted combat position can defeat approximately six full-health enemies per minute, ignoring its own injuries and interruptions.

An enemy production interval of five seconds produces twelve enemies per minute.

This may overwhelm even competent early defensive layouts.

The initial ten-second interval is intended to make rotation, flanking, and recovery easier to validate before increasing enemy pressure.

### 24.2. Balance relationships

Important relationships include:

- Enemy production versus friendly combat throughput.
- Friendly recovery time versus reinforcement interval.
- Gate traversal time versus movement time.
- Gate durability versus the value of its shortcut.
- Muster duration versus offensive opportunity.
- Home accessibility versus defensive sustainability.

Balance should focus on these relationships rather than individual numbers in isolation.

## 25. Prototype development plan

### Milestone 1: Simulation primitives

Build a headless simulation containing:

- Grid and shared edges.
- Movement.
- Occupancy.
- Walls.
- Gates.
- Base interiors.
- Health and combat.
- Structural destruction.
- Enemy production.
- Capture conditions.

Validate the primitives independently before introducing sophisticated behavior.

### Milestone 2: Autonomous agents

Implement:

- Friendly navigation.
- Enemy partial knowledge.
- Enemy exploration.
- Automatic combat.
- Friendly retreat and recovery.
- Defensive assistance.
- Shared friendly intent.
- Offensive muster and commitment.

Use simple deterministic behavior rules.

Avoid generalized or excessively elaborate AI frameworks.

### Milestone 3: Architecture benchmarks

Construct representative labyrinths and compare their performance.

Tune navigation, combat, recovery, and production until architecture produces meaningful differences.

Do not build the polished interface before the core simulation demonstrates the intended behavior.

### Milestone 4: Playable visual prototype

Introduce:

- Canvas rendering.
- Wall and gate construction.
- Home placement.
- Start and restart.
- Pause and speed controls.
- Basic agent inspection.
- Local saving.

The visual prototype should make simulated behavior understandable.

### Milestone 5: Additional intelligence

Introduce:

- Following friendly agents.
- Gate tailgating behavior.
- Enemy knowledge sharing.
- More intelligent breaching.
- Improved defensive rotation.

Validate that each capability produces meaningful new architectural challenges.

### Milestone 6: Traps

Add one basic trap only after walls, gates, and agents demonstrate sufficient depth.

Compare the resulting gameplay against the trap-free prototype.

If traps make architecture less important rather than more important, reconsider their inclusion.

### Milestone 7: Polish

Improve:

- Visual design.
- Animation.
- Audio.
- Mobile construction.
- Tutorials.
- Level progression.
- Optional diagnostics.

## 26. Automated architecture benchmarks

The primary design thesis must be tested through controlled simulation.

### 26.1. Baseline layouts

| Layout | Purpose |
|---|---|
| Open field | Control; establishes combat performance without architecture. |
| Sealed fortress | Negative control; cannot initiate an offensive. |
| Single-gate fortress | Tests concentrated defense and congestion. |
| Serpentine maze | Tests path length without friendly shortcuts. |
| Gate-connected loop | Tests asymmetric mobility and rotation. |
| Branching labyrinth | Tests exploration costs and information asymmetry. |
| Gate-heavy layout | Tests whether gate spam dominates. |
| Random construction | Tests the value of deliberate architecture. |

All layouts use the same maximum construction allowance.

The open field intentionally leaves its allowance unused.

Where practical, built layouts should consume comparable amounts of allowance.

### 26.2. Experimental controls

Comparisons should use identical:

- Friendly force sizes.
- Agent capabilities.
- Enemy configurations.
- Base locations.
- Time limits.
- Simulation seeds.

Mirror or rotate layouts and vary seeds to detect directional or ordering biases.

### 26.3. Metrics

Record:

- Victory rate.
- Battle duration.
- Friendly survivors.
- Enemy casualties.
- Structural destruction.
- Time until the first offensive.
- Offensive group size.
- Friendly recovery time.
- Time lost to congestion.
- Friendly travel time.
- Enemy travel time.
- Gate usage.
- Gate tailgating.
- Enemy map discovery.

Diagnostics should distinguish between architectural failures and agent decision-making failures.

### 26.4. Primary validation

The most important benchmark is:

**Can the exact same eight friendly agents lose on an open battlefield but consistently defeat the same opponent when given a cleverly designed labyrinth?**

The gate-connected labyrinth should exhibit measurable advantages in friendly mobility, recovery, and combat positioning.

It need not outperform every other architecture against every opponent.

The goal is meaningful architectural diversity, not a single mathematically optimal maze.

### 26.5. Secondary validation

Verify that:

- Sealing the home cannot produce victory.
- Friendly agents do not indefinitely trickle into enemy territory individually.
- Recovery does not create an internal occupancy bottleneck.
- Home access and surrounding architecture still matter.
- Gate destruction creates meaningful vulnerabilities.
- Gate-heavy construction does not universally dominate.
- More sophisticated enemies challenge previously successful designs.
- Battles reliably resolve.
- Small architectural modifications can produce substantial outcome changes.

## 27. Essential simulation tests

Before balance testing, verify these rules independently.

### Movement

- Walls prevent traversal.
- Agents cannot stack outside bases.
- Opposing agents cannot swap positions.
- Friendly agents can exchange positions across valid edges.
- Movement reservations prevent conflicting destination claims.

### Gates

- Friendly agents can open closed gates.
- Enemies cannot independently open hostile gates.
- Enemies can traverse open gates.
- In-progress crossings finish before closure.
- New enemy crossings cannot begin on the closing tick.
- Destroyed gates behave as open edges.

### Home

- All friendly agents can begin inside the home.
- Multiple injured agents recover simultaneously.
- Entry and exit respect surrounding barriers.
- Occupied neighboring squares prevent deployment.
- Hostile occupation suspends healing.
- Internal agents do not contest capture.
- Internal agents can emerge to contest occupation.

### Combat

- Attacks respect walls and closed gates.
- Simultaneous attacks resolve fairly.
- Structural destruction changes traversability.
- Incapacitated agents are removed.

### Enemy production

- Production occurs at the specified interval.
- Occupied exits prevent deployment.
- Blocked deployment does not accumulate an unlimited backlog.
- Hostile base occupation suspends production.

### Capture

- Uncontested occupation advances capture.
- Valid adjacent defenders contest capture.
- Defenders separated by walls do not contest capture.
- Interrupted occupation resets capture progress.
- Simultaneous completed captures produce a draw.

### Knowledge

- Enemies cannot navigate using undiscovered map information.
- Following requires actual observation.
- Shared discoveries originate from observed information.

### Determinism

- Identical inputs produce identical event traces.
- Different rendering speeds produce identical simulation outcomes.
- Pausing and resuming do not change outcomes.
- Restoring a serialized state reproduces subsequent events.

## 28. Explicit non-goals

Version 0.3 deliberately excludes:

- Currency.
- Resource gathering.
- Production economies.
- Food.
- Population management.
- Civilization simulation.
- Conventional defensive towers.
- Weapons and equipment.
- Unit classes.
- Individual character progression.
- Technology trees.
- Stamina and morale.
- Dedicated healing buildings.
- Home upgrades.
- Squad management.
- Manual combat orders.
- Manual gate operation.
- Construction during battle.
- Persistent structural damage.
- Multiple friendly bases.
- Multiplayer.
- Procedural campaigns.

These exclusions are fundamental to the intended simplicity of the game.

New systems should be introduced only in response to demonstrated limitations.

## 29. Remaining design questions

These questions should be resolved through simulation and playtesting rather than further speculative design.

- Can minimal collective behavior produce convincing offensives?
- How much offensive coordination is sufficient without making agents feel artificially perfect?
- Does the home create overly powerful defensive positions?
- Does healing need to be slower or faster?
- Are gates vulnerable enough to discourage indiscriminate placement?
- Does enemy exploration produce interesting behavior before sophisticated pursuit is introduced?
- How effectively do narrow corridors limit numerical superiority?
- Does information erosion naturally encourage counterattacks?
- Can different opponents reward substantially different labyrinths?
- Are traps necessary at all?

The prototype should answer these questions before the specification expands further.

## 30. The essential experience

The player places a little home on an empty grid.

They draw walls.

They introduce gates between corridors.

They press Start.

Their agents emerge.

Enemies arrive, explore, and attempt to penetrate the labyrinth. Defenders fight, retreat through gates, recover at home, and return.

The battle develops a rhythm.

An unexpected breach changes the situation. A previously overlooked shortcut becomes important. Several healthy agents assemble and begin advancing beyond the walls.

The enemy base is captured.

Or the home falls.

The player sees what happened, moves a few walls, and tries again.

There are no upgrades to purchase, units to micromanage, or resources to collect.

Only architecture, intelligent behavior, and the consequences of design.

**Build something clever. Watch it come alive. Make it better.**

---

## Appendix A: Revision history

### v0.1

- Established maze defense as the central mechanic.
- Introduced edge-based walls, gates, traps, and autonomous defenders.
- Used physical capture-the-flag gameplay.

### v0.2

- Introduced a continuously spawning external enemy base.
- Made offensive success necessary for victory.
- Replaced flag extraction with territorial capture.
- Established finite friendly agents.
- Removed the economy, stamina, unit classes, and persistent attrition.
- Established headless simulation as the foundation.

### v0.3

- Replaced the friendly flag with a multi-occupant home.
- Eliminated healing-square congestion through interior occupancy.
- Added minimal collective offensive coordination.
- Clarified agent retreat and recovery behavior.
- Defined deterministic gate timing and tailgating.
- Clarified friendly position exchanges.
- Defined base occupation and contestation.
- Clarified enemy production during blocked deployment.
- Reduced initial enemy production to one agent every ten seconds.
- Established equal initial allowance costs for walls and gates.
- Expanded deterministic simulation requirements and automated tests.
- Prioritized headless architectural benchmarks before visual implementation.
- Preserved the minimal player-facing construction palette.
