module camelot/cmd/bifrost-router

go 1.23

require (
	camelot/kernel/bifrost v0.0.0
	camelot/kernel/sentinel v0.0.0
)

replace (
	camelot/kernel/bifrost => ../../01_KERNEL/bifrost
	camelot/kernel/sentinel => ../../01_KERNEL/sentinel
)
