.PHONY: up exploit logs shell down modern-safety modern-positive modern-controls fj2-safety fj2-positive fj2-controls
up:        ## build + start the lab
	docker compose up -d --build
exploit:   ## fire the one-payload RCE and show proof
	bash exploit/exploit.sh
logs:      ## tail both services
	docker compose logs -f
shell:     ## shell into the target container
	docker compose exec target sh
down:      ## stop + remove the lab
	docker compose down -v
modern-safety: ## verify the modern lab has no process-execution primitive
	cd modern-fd && ./scripts/static-safety-check.sh
modern-positive: ## run the marker-only Boot 3/JDK 17 fixed-DTO reproduction
	cd modern-fd && ./scripts/run-positive.sh
modern-controls: ## run ordinary/no-seed/wrong-FD/SafeMode controls
	cd modern-fd && ./scripts/run-controls.sh
fj2-safety: ## verify the fastjson2 lab payload is marker-only
	cd fastjson2 && ./scripts/static-safety-check.sh
fj2-positive: ## fastjson2 default-config remote class load (autoType NOT enabled)
	cd fastjson2 && ./scripts/run-positive.sh
fj2-controls: ## fastjson2 controls: plain parse / safeMode / JDK17 / Jackson / allowlist
	cd fastjson2 && ./scripts/run-controls.sh
