# Implemented physics model

The first increment reports a transparent steady-state design heat-loss estimate for exactly one zone. The calculation is withheld until the zone inputs and at least one complete envelope boundary are entered.

- Planar transmission coefficient: `H_trans = Σ(U_i × A_i)` in W/K.
- Ventilation coefficient: `H_vent = ρ × cp × V × n / 3600` in W/K, with `ρ = 1.2 kg/m³`, `cp = 1005 J/(kg·K)`, zone volume `V` in m³, and air-change rate `n` in h⁻¹.
- Design heat load: `Q = (H_trans + H_vent) × max(0, T_set − T_out)` in W.

U-values can be supplied directly or calculated in the workbench with `R = Rsi + Σ(d/λ) + Rse`. Example layers and surface films are illustrative, not manufacturer data. Ground-contact structures, thermal bridges, solar gains and regulatory compliance are outside the design model.

The transient workbench solves one effective-capacitance node per zone with backward Euler. Adjacent-zone conductances are symmetric. Constant internal gains and capacity-limited heating/cooling are applied per step; thermostat demand uses previous-step temperatures and may drift from setpoint under load. Use a shorter step to check control sensitivity. Weather can be held constant or imported as a piecewise-constant series; steps split at weather changes and the end of the heating outage. Demand and equipment input (demand divided by assumed constant COP) are reported separately. There is no modeled air/mass separation, automatic solar calculation, or ground coupling.

The condensation screen compares a supplied surface temperature with the Magnus dew-point approximation over its stated range. Passive calibration fits `ln((T − Tout)/(T0 − Tout)) = −t/τ` on observations inside a user-selected interval. It identifies `τ = C/H` only under approximately constant outdoors and negligible gains and interzone exchange. RMSE describes residuals, not parameter uncertainty. No output is a certified building assessment.

The separate solar tool uses the NOAA fractional-year solar-position approximation and projects supplied direct normal irradiance onto vertical glazing; isotropic diffuse sky contributes half the supplied horizontal diffuse irradiance. It omits ground reflection, terrain and time-varying obstructions, and reports a point-in-time estimate rather than adding it to the simulation. Scenario costs use one user-supplied fixed price per input kWh and exclude fixed charges.
