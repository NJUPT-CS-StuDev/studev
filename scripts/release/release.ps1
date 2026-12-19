# Historical command retained only to direct existing callers to the protected cloud entry points.
param([Parameter(Mandatory, Position=0)][string]$Stage)
throw "Local release stage '$Stage' is retired. Run the native cloud candidates, 'Prepare official release in cloud', then 'Distribute signed release' on main. See scripts/release/README.md. Nothing was built or published."
