# JMeter 5.5 + plugin "Custom Thread Groups" (Ultimate Thread Group), en deux variantes :
#   - runner : ligne de commande (-n), pour MESURER   -> run.sh / run.ps1 / CI
#   - gui    : GUI dans le navigateur (noVNC), pour CONCEVOIR et DÉBOGUER les plans
# La GUI est construite PAR-DESSUS le runner : même JMeter, même plugin, même JVM.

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

# ---------------------------------------------------------------- gui
FROM runner AS gui

# Écran virtuel (Xvfb) + gestionnaire de fenêtres (fluxbox) + serveur VNC (x11vnc),
# puis noVNC/websockify pour afficher l'écran dans un navigateur.
# noVNC et websockify ne sont pas empaquetés pour Alpine 3.12 (base de l'image JMeter) :
# archives GitHub à version fixe, empreintes vérifiées.
RUN apk add --no-cache xvfb x11vnc fluxbox python3 \
 && curl -fsSL -o /tmp/novnc.tgz https://github.com/novnc/noVNC/archive/refs/tags/v1.7.0.tar.gz \
 && curl -fsSL -o /tmp/websockify.tgz https://github.com/novnc/websockify/archive/refs/tags/v0.13.0.tar.gz \
 && echo "b1003a11b6e6e8d8f7f5e5586daae7f8ca651d8aee0aa155ff9ac841c48f52c6  /tmp/novnc.tgz" | sha256sum -c - \
 && echo "b6413e364efd04f3c92ec8c17747e3c4adc20157c2ef1c5d019a26d944a46df8  /tmp/websockify.tgz" | sha256sum -c - \
 && mkdir -p /opt/novnc /opt/websockify \
 && tar -xzf /tmp/novnc.tgz -C /opt/novnc --strip-components=1 \
 && tar -xzf /tmp/websockify.tgz -C /opt/websockify --strip-components=1 \
 && rm /tmp/novnc.tgz /tmp/websockify.tgz \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

COPY --chmod=755 gui/start-gui.sh /usr/local/bin/start-gui.sh
EXPOSE 6080
ENTRYPOINT ["/usr/local/bin/start-gui.sh"]
