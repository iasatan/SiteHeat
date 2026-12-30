# Implemented physics model

The first increment reports a transparent steady-state design heat-loss estimate for exactly one zone. The calculation is withheld until the zone inputs and at least one complete envelope boundary are entered.

- Planar transmission coefficient: `H_trans = Σ(U_i × A_i)` in W/K.
- Ventilation coefficient: `H_vent = ρ × cp × V × n / 3600` in W/K, with `ρ = 1.2 kg/m³`, `cp = 1005 J/(kg·K)`, zone volume `V` in m³, and air-change rate `n` in h⁻¹.
- Design heat load: `Q = (H_trans + H_vent) × max(0, T_set − T_out)` in W.

U-values are user-supplied; the application does not currently derive them from a material catalog. Ground-contact structures, thermal bridges, solar/internal gains, humidity, dynamic behavior, system efficiency, and regulatory compliance are outside this model. The output must not be interpreted as a certified building assessment.
