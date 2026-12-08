# JMeter 5.6.3 (Java 17) + plugin "Custom Thread Groups" (Ultimate Thread Group), en deux variantes :
#   - runner : ligne de commande (-n), pour MESURER   -> run.sh / run.ps1 / CI
#   - gui    : GUI dans le navigateur (noVNC), pour CONCEVOIR et DÉBOGUER les plans
# La GUI reprend le JMeter et les plugins du runner, copiés tels quels, sur la même version de Java.

# Version de JMeter, commune aux deux étapes.
ARG JMETER_VERSION=5.6.3

# ---------------------------------------------------------------- runner
# Java 17 : version recommandée par JMeter 5.6.3, et minimum annoncé pour JMeter 6.
# Image officielle Eclipse Temurin (JRE, Alpine), épinglée à sa version exacte et à son empreinte.
# Cette JRE est sans affichage (headless) : idéale pour mesurer, inutilisable pour la GUI.
FROM eclipse-temurin:17.0.21_9-jre-alpine@sha256:e2ba4e947bd5e236a9866fbdda03e4936036cb9e9d16ea0d84d103d6634a5c21 AS runner

# JMeter depuis l'archive officielle d'Apache (URL permanente, contrairement aux miroirs
# qui ne gardent que la dernière version). Empreinte SHA-512 publiée par Apache, vérifiée :
# une archive altérée ou tronquée fait échouer la construction.
ARG JMETER_VERSION
ARG JMETER_SHA512=5978a1a35edb5a7d428e270564ff49d2b1b257a65e17a759d259a9283fc17093e522fe46f474a043864aea6910683486340706d745fcdf3db1505fd71e689083
ENV JMETER_HOME=/opt/apache-jmeter-${JMETER_VERSION}
ENV PATH=${JMETER_HOME}/bin:${PATH}
# curl : téléchargements ci-dessous et sonde de run.sh / run.ps1 ;
# su-exec : cf. docker-entrypoint.sh ; tzdata : variable TZ du docker-compose.yml.
# docs/ (site web et javadoc) est inutile à l'exécution ; printable_docs/ est gardé (aide de la GUI).
RUN apk add --no-cache curl su-exec tzdata \
 && curl -fsSL -o /tmp/jmeter.tgz \
        https://archive.apache.org/dist/jmeter/binaries/apache-jmeter-${JMETER_VERSION}.tgz \
 && echo "${JMETER_SHA512}  /tmp/jmeter.tgz" | sha512sum -c - \
 && tar -xzf /tmp/jmeter.tgz -C /opt \
 && rm -rf /tmp/jmeter.tgz ${JMETER_HOME}/docs

# Ultimate Thread Group : nécessaire pour reproduire les "stages" k6 (montée ET descente).
# Empreintes SHA-256 vérifiées : un jar altéré ou tronqué fait échouer la construction.
ARG MAVEN=https://repo1.maven.org/maven2/kg/apc
RUN curl -fsSL -o ${JMETER_HOME}/lib/ext/jmeter-plugins-casutg-2.10.jar \
        ${MAVEN}/jmeter-plugins-casutg/2.10/jmeter-plugins-casutg-2.10.jar \
 && curl -fsSL -o ${JMETER_HOME}/lib/jmeter-plugins-cmn-jmeter-0.7.jar \
        ${MAVEN}/jmeter-plugins-cmn-jmeter/0.7/jmeter-plugins-cmn-jmeter-0.7.jar \
 && echo "49f8f78d24c6c217b2ba233bc18920d9fc7006d8709b84c8a609795295e702dd  ${JMETER_HOME}/lib/ext/jmeter-plugins-casutg-2.10.jar" | sha256sum -c - \
 && echo "98124a4ea7c68f099835a00d91ce84b3d0e537d88dd4ca63ba8af704193bf3e6  ${JMETER_HOME}/lib/jmeter-plugins-cmn-jmeter-0.7.jar" | sha256sum -c -

# su-exec : lancer JMeter sous l'identité du propriétaire du dossier monté (cf. docker-entrypoint.sh).
# HOME inscriptible quel que soit cet utilisateur (préférences Java, fichiers récents de la GUI).
ENV HOME=/tmp
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

# ---------------------------------------------------------------- gui
# Même version de Java que le runner (Temurin 17.0.21+9), mais en variante Ubuntu : les builds
# Temurin pour Alpine n'ont pas libawt_xawt.so, la bibliothèque qui affiche les fenêtres Swing
# (sans elle : "No X11 DISPLAY variable was set, or no headful library support was found").
FROM eclipse-temurin:17.0.21_9-jre-noble@sha256:ae8ca912a35034f0edf84bf2f9d15b087829127778aa262cd20dffb281bb9285 AS gui

# Écran virtuel (Xvfb) + gestionnaire de fenêtres (fluxbox) + serveur VNC (x11vnc),
# puis noVNC/websockify pour afficher l'écran dans un navigateur.
# libxext6, libxrender1, libxtst6, libxi6 : bibliothèques X11 que charge l'interface Swing.
# gosu : équivalent Ubuntu de su-exec, même syntaxe (cf. gui/start-gui.sh).
# noVNC et websockify : archives GitHub à version fixe, empreintes vérifiées.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        curl ca-certificates xvfb x11vnc fluxbox python3 gosu \
        libxext6 libxrender1 libxtst6 libxi6 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/novnc.tgz https://github.com/novnc/noVNC/archive/refs/tags/v1.7.0.tar.gz \
 && curl -fsSL -o /tmp/websockify.tgz https://github.com/novnc/websockify/archive/refs/tags/v0.13.0.tar.gz \
 && echo "b1003a11b6e6e8d8f7f5e5586daae7f8ca651d8aee0aa155ff9ac841c48f52c6  /tmp/novnc.tgz" | sha256sum -c - \
 && echo "b6413e364efd04f3c92ec8c17747e3c4adc20157c2ef1c5d019a26d944a46df8  /tmp/websockify.tgz" | sha256sum -c - \
 && mkdir -p /opt/novnc /opt/websockify \
 && tar -xzf /tmp/novnc.tgz -C /opt/novnc --strip-components=1 \
 && tar -xzf /tmp/websockify.tgz -C /opt/websockify --strip-components=1 \
 && rm /tmp/novnc.tgz /tmp/websockify.tgz \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix

# Même JMeter et mêmes plugins que le runner : copiés tels quels depuis l'étape runner.
ARG JMETER_VERSION
ENV JMETER_HOME=/opt/apache-jmeter-${JMETER_VERSION}
ENV PATH=${JMETER_HOME}/bin:${PATH}
ENV HOME=/tmp
COPY --from=runner ${JMETER_HOME} ${JMETER_HOME}

COPY --chmod=755 gui/start-gui.sh /usr/local/bin/start-gui.sh
EXPOSE 6080
ENTRYPOINT ["/usr/local/bin/start-gui.sh"]
