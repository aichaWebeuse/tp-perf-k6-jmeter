# JMeter 5.5 + plugin "Custom Thread Groups" (Ultimate Thread Group)
#   - runner : ligne de commande (-n), pour MESURER   -> run.sh / run.ps1 / CI

# ---------------------------------------------------------------- runner
FROM justb4/jmeter:5.5 AS runner

# Ultimate Thread Group : nécessaire pour reproduire les "stages" k6 (montée ET descente).
# Empreintes SHA-256 vérifiées : un jar altéré ou tronqué fait échouer la construction.
ARG MAVEN=https://repo1.maven.org/maven2/kg/apc
RUN curl -fsSL -o ${JMETER_HOME}/lib/ext/jmeter-plugins-casutg-2.10.jar \
        ${MAVEN}/jmeter-plugins-casutg/2.10/jmeter-plugins-casutg-2.10.jar \
 && curl -fsSL -o ${JMETER_HOME}/lib/jmeter-plugins-cmn-jmeter-0.7.jar \
        ${MAVEN}/jmeter-plugins-cmn-jmeter/0.7/jmeter-plugins-cmn-jmeter-0.7.jar \
 && echo "49f8f78d24c6c217b2ba233bc18920d9fc7006d8709b84c8a609795295e702dd  ${JMETER_HOME}/lib/ext/jmeter-plugins-casutg-2.10.jar" | sha256sum -c - \
 && echo "98124a4ea7c68f099835a00d91ce84b3d0e537d88dd4ca63ba8af704193bf3e6  ${JMETER_HOME}/lib/jmeter-plugins-cmn-jmeter-0.7.jar" | sha256sum -c - \
 && apk add --no-cache su-exec

# su-exec : lancer JMeter sous l'identité du propriétaire du dossier monté (cf. docker-entrypoint.sh).
# HOME inscriptible quel que soit cet utilisateur (préférences Java, fichiers récents de la GUI).
ENV HOME=/tmp
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
