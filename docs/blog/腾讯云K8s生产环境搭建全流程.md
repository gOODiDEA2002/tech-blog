# 腾讯云K8s生产环境搭建全流程

## 一、背景与目标

### 1.1 项目背景

2024年负责一个电商SaaS项目的基础设施搭建,系统包含17个微服务、4个前端应用,以及完整的中间件栈(MySQL、Redis、RabbitMQ、Elasticsearch、Nacos、Seata)。

客户提出了三个核心要求:高可用、可扩展、成本可控。这三个目标之间存在一定矛盾,需要在技术方案中做出权衡。

项目面临的主要挑战:
- 之前主要是单机或主从架构,这次需要搭建K8s集群
- 客户预算有限,无法采用大厂级别的资源配置
- 需要在稳定性和成本之间找到平衡点

### 1.2 技术目标

经过需求分析和技术评估,确定了以下技术目标:

- **高可用性**: 采用3节点Master集群,提供基础的高可用保障
- **弹性扩展**: 初期2个Worker节点,预留扩容能力
- **成本优化**: 中间件采用Docker集中部署,降低机器成本
- **可观测性**: 部署Prometheus+Grafana监控体系

核心设计理念是在满足业务需求的前提下,优先考虑成本效益。

### 1.3 资源规划

资源规划经过多轮优化。初始方案(5 Master + 5 Node)月成本约¥20,000,超出预算。经过技术评估和方案调整,最终确定如下配置:

| 服务器类型 | 配置 | 数量 | 用途 | 月成本 |
|----------|------|-----|-----|------|
| Entry节点 | 2C/4G | 1 | Nginx负载均衡 | ¥300 |
| Middleware | 8C/32G | 1 | 中间件集群 | ¥1200 |
| K8s Master | 4C/8G | 3 | 控制平面 | ¥900 |
| K8s Node | 8C/32G | 2 | 应用服务 | ¥2400 |
| Jumpserver | 4C/8G | 1 | 堡垒机 | ¥200 |

**总计**: 8台云主机,月成本约¥5000(腾讯云包年优惠)

**方案权衡分析**:
- ✅ Master三节点满足基本高可用需求
- ✅ 成本控制在预算范围内
- ⚠️ 中间件单节点存在风险,通过定时备份降低影响
- ⚠️ Worker节点数量有限,需关注后期扩容

该方案在高可用性、可扩展性和成本之间取得了较好的平衡,适合中小规模业务的生产环境。

---

## 二、整体架构设计

### 2.1 架构拓扑图

```mermaid
graph TB
    subgraph 外网访问层
        Internet[互联网用户]
        Internet --> Nginx[Entry节点<br/>Nginx + Squid]
    end
    
    subgraph 内网访问层
        JumpServer[堡垒机<br/>JumpServer]
    end
    
    subgraph 应用层 - K8s集群
        Nginx --> |负载均衡| K8sMaster[3个Master节点<br/>10.0.30.10/11/12]
        
        K8sMaster --> K8sNode1[Node-01<br/>10.0.30.20]
        K8sMaster --> K8sNode2[Node-02<br/>10.0.30.21]
        
        subgraph K8s服务
            K8sNode1 --> Gateway[API网关]
            K8sNode1 --> Services[微服务集群<br/>17个服务]
            K8sNode2 --> Websites[前端应用<br/>4个站点]
        end
    end
    
    subgraph 中间件层 - Docker部署
        Middleware[Middleware节点<br/>10.0.20.10]
        
        subgraph 中间件服务
            Middleware --> MySQL[(MySQL 8.3)]
            Middleware --> Redis[(Redis 7.2)]
            Middleware --> RabbitMQ[RabbitMQ]
            Middleware --> ES[Elasticsearch]
            Middleware --> Nacos[Nacos配置中心]
            Middleware --> Seata[Seata分布式事务]
        end
    end
    
    subgraph 运维监控层
        Prometheus[Prometheus]
        Grafana[Grafana]
        ELK[ELK日志栈]
        
        Services -.-> |指标采集| Prometheus
        Prometheus --> Grafana
        Services -.-> |日志推送| ELK
    end
    
    Gateway --> Services
    Services --> MySQL
    Services --> Redis
    Services --> RabbitMQ
    Services --> Nacos
    
    JumpServer -.-> |SSH管理| K8sMaster
    JumpServer -.-> |SSH管理| Middleware
    
    style Nginx fill:#ff9999
    style K8sMaster fill:#99ccff
    style Middleware fill:#99ff99
    style Prometheus fill:#ffcc99
```

### 2.2 网络规划

#### VPC划分

```
weigan-vpc: 10.0.0.0/16
├── entry子网:      10.0.10.0/24  (Entry、JumpServer)
├── middleware子网: 10.0.20.0/24  (中间件节点)
└── k8s子网:        10.0.30.0/24  (K8s集群)

K8s内部网络:
├── Pod网段:        172.16.0.0/16 (Calico)
└── Service网段:    10.96.0.0/12
```

#### 网络互访规则

| 源 | 目标 | 说明 |
|----|------|------|
| Entry | Middleware、K8s | Nginx转发、代理访问 |
| K8s | Entry、Middleware | 访问中间件、外网代理 |
| Middleware | Entry | 外网代理访问 |
| JumpServer | All | 运维管理通道 |

#### 安全组配置

```bash
# 公网入站(Entry节点)
- 60022(SSH), 80(HTTP), 443(HTTPS)

# 内网互访
- entry子网: 允许与middleware、k8s双向通信
- middleware子网: 允许与entry、k8s通信
- k8s子网: 允许内部互访 + 访问middleware
```

### 2.3 技术选型说明

| 组件 | 选型 | 原因 |
|------|------|------|
| 容器运行时 | containerd | 官方推荐,性能优于Docker |
| 网络插件 | Calico | 支持NetworkPolicy,性能好 |
| Ingress | Traefik | 配置简单,支持动态更新 |
| 监控 | Prometheus + Grafana | 云原生标准方案 |
| 日志 | ELK Stack | 成熟的日志分析方案 |
| 镜像仓库 | Harbor | 企业级私有仓库 |

---

## 三、基础环境准备

### 3.1 操作系统优化

所有节点统一使用 **Ubuntu Server 22.04**,进行以下优化:

#### 内核参数调优

```bash
cat > /etc/sysctl.d/99-custom.conf << EOF
# K8s必需参数
net.bridge.bridge-nf-call-iptables = 1
net.bridge.bridge-nf-call-ip6tables = 1
net.ipv4.ip_forward = 1

# 高并发优化
fs.file-max = 512000
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 4096
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 30

# 启用BBR拥塞控制
net.ipv4.tcp_congestion_control = bbr

# 禁用IPv6
net.ipv6.conf.all.disable_ipv6 = 1
EOF

sysctl --system
```

#### 连接数限制

```bash
cat > /etc/security/limits.conf << EOF
*         hard    nofile      512000
*         soft    nofile      512000
root      hard    nofile      512000
root      soft    nofile      512000
EOF
```

#### SSH安全加固

```bash
cat > /etc/ssh/sshd_config << EOF
Port 60022                        # 修改默认端口
PasswordAuthentication no         # 禁用密码登录
PermitRootLogin prohibit-password # 禁止root密码登录
ClientAliveInterval 60            # 心跳保活
EOF

systemctl restart sshd
```

### 3.2 Docker安装与配置

```bash
# 安装Docker(中间件节点需要)
curl -fsSL get.docker.com -o get-docker.sh
sudo sh get-docker.sh --mirror Aliyun

# 配置Docker daemon
mkdir -p /data/docker
cat > /etc/docker/daemon.json << EOF
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "100m",
    "max-file": "3"
  },
  "registry-mirrors": [
    "https://mirror.ccs.tencentyun.com"
  ],
  "data-root": "/data/docker",
  "default-address-pools": [
    {"base": "172.20.0.0/16", "size": 24},
    {"base": "172.30.0.0/16", "size": 24}
  ]
}
EOF

systemctl restart docker
```

**配置说明**:
- `log-opts`: 限制单个容器日志最大100MB,避免磁盘爆满
- `registry-mirrors`: 使用腾讯云镜像加速
- `data-root`: 数据存储到独立数据盘
- `default-address-pools`: 自定义Docker网络段,避免与内网冲突

### 3.3 外网代理配置

由于K8s节点无公网IP,需要通过Entry节点代理访问外网:

#### Entry节点部署Squid

```bash
sudo apt install squid

cat > /etc/squid/squid.conf << EOF
http_port 8080
acl localnet src 10.0.10.0/24 
acl localnet src 10.0.20.0/24
acl localnet src 10.0.30.0/24
http_access allow localnet
http_access deny all

cache_dir ufs /data/squid/cache 100 16 256
cache_mem 2048 MB
EOF

systemctl restart squid
```

#### 其他节点配置代理

```bash
cat > /etc/environment << EOF
http_proxy=http://10.0.10.10:8080
https_proxy=http://10.0.10.10:8080
no_proxy=localhost,127.0.0.1,10.0.0.0/8,172.16.0.0/16,10.96.0.0/12,.svc,.cluster.local
EOF

# Docker代理配置
mkdir -p /etc/systemd/system/docker.service.d/
cat > /etc/systemd/system/docker.service.d/http-proxy.conf << EOF
[Service]
Environment="HTTP_PROXY=http://10.0.10.10:8080"
Environment="HTTPS_PROXY=http://10.0.10.10:8080"
Environment="NO_PROXY=localhost,10.0.10.0/24,10.0.20.0/24,10.0.30.0/24"
EOF

systemctl daemon-reload
systemctl restart docker
```

**避坑提示**:
- `no_proxy`必须包含K8s的Service网段`10.96.0.0/12`,否则Pod无法访问K8s API
- 测试时记得 `source /etc/environment` 加载环境变量

---

## 四、中间件部署(Docker Compose)

### 4.1 为什么中间件用Docker而非K8s?

**决策考量**:
1. **资源利用**:中间件比较吃资源,独立节点部署性能更稳定
2. **数据持久化**:直接挂载宿主机目录,数据管理更简单
3. **运维便利**:出问题直接SSH上去排查,比K8s里调试方便
4. **成本优化**:不占用K8s节点资源,应用服务可获得更多资源

### 4.2 存储规划

Middleware节点挂载2块数据盘:
- `/data/hot` (SSD,200GB): MySQL、Redis、RabbitMQ等热数据
- `/data/cold` (HDD,500GB): Elasticsearch、MinIO等冷数据

```bash
# 挂载数据盘
sudo fdisk /dev/vdb  # hot盘
sudo mkfs.ext4 /dev/vdb1
sudo mount /dev/vdb1 /data/hot

sudo fdisk /dev/vdc  # cold盘
sudo mkfs.ext4 /dev/vdc1
sudo mount /dev/vdc1 /data/cold

# 写入fstab自动挂载
echo '/dev/vdb1 /data/hot ext4 defaults 0 0' >> /etc/fstab
echo '/dev/vdc1 /data/cold ext4 defaults 0 0' >> /etc/fstab
```

### 4.3 Docker Compose配置(精简版)

```yaml
version: '3'
services: 
  mysql:
    image: harbor.dllll.xyz/middleware/mysql:8.3.0
    restart: always
    ports:
      - 3306:3306
    volumes:
      - /data/hot/mysql:/var/lib/mysql
      - ./config/my.cnf:/etc/mysql/conf.d/my.cnf
      - ./config/mysql_init:/docker-entrypoint-initdb.d
    environment:
      MYSQL_ROOT_PASSWORD: ${MYSQL_PASSWORD}
      TZ: Asia/Shanghai
    networks: 
      - network

  redis:
    image: harbor.dllll.xyz/middleware/redis:7.2.4
    restart: always
    ports:
      - 6379:6379
    volumes: 
      - /data/hot/redis:/data
    command: redis-server --requirepass ${REDIS_PASSWORD} --appendonly yes
    networks: 
      - network

  nacos:
    image: harbor.dllll.xyz/middleware/nacos-server:v2.3.2
    restart: always
    depends_on:
      mysql:
        condition: service_healthy  # 等MySQL启动完成
    environment:
      MODE: standalone
      NACOS_AUTH_ENABLE: true
      SPRING_DATASOURCE_PLATFORM: mysql
      MYSQL_SERVICE_HOST: 10.0.20.10
      MYSQL_SERVICE_DB_NAME: nacos
    ports:
      - 8848:8848
      - 9848:9848
    networks: 
      - network

  elasticsearch:
    image: harbor.dllll.xyz/middleware/elasticsearch:7.17.19
    restart: always
    volumes:
      - /data/cold/es7/data:/usr/share/elasticsearch/data
      - ./config/ik:/usr/share/elasticsearch/plugins/ik  # IK分词器
    environment:
      discovery.type: single-node
      ES_JAVA_OPTS: -Xms2g -Xmx2g  # 生产环境建议2G起步
    ports: 
      - 9200:9200
    networks: 
      - network

networks:
  network:
    driver: bridge
```

### 4.4 关键配置说明

#### MySQL优化配置

```ini
# my.cnf
[mysqld]
# 连接数
max_connections = 1000

# 缓冲池大小(建议为物理内存的50-70%)
innodb_buffer_pool_size = 16G

# 日志配置
innodb_log_file_size = 512M
innodb_flush_log_at_trx_commit = 2  # 性能优先,允许丢失1秒数据

# 字符集
character-set-server = utf8mb4
collation-server = utf8mb4_unicode_ci
```

#### Nacos高可用配置

```yaml
# application.yml
nacos:
  security:
    ignore:
      urls: /,/error,/**/*.css,/**/*.js  # 静态资源放行
  
spring:
  datasource:
    platform: mysql
    # 使用连接池
    hikari:
      maximum-pool-size: 50
      minimum-idle: 10
```

### 4.5 启动与健康检查

```bash
# 启动所有服务
docker compose -f middleware-prod.yml up -d

# 检查服务状态
docker ps
docker logs -f nacos  # 查看启动日志

# 健康检查
curl http://10.0.20.10:3306  # MySQL
curl http://10.0.20.10:8848/nacos  # Nacos
redis-cli -h 10.0.20.10 -a password ping  # Redis
```

---

## 五、Kubernetes集群部署

### 5.1 K8s节点准备

#### 安装containerd

```bash
apt-get update
apt-get install -y containerd

# 生成默认配置
mkdir -p /etc/containerd
containerd config default > /etc/containerd/config.toml

# 关键配置修改
cat > /etc/containerd/config.toml << EOF
version = 2
[plugins."io.containerd.grpc.v1.cri"]
  sandbox_image = "registry.aliyuncs.com/google_containers/pause:3.9"
  
  [plugins."io.containerd.grpc.v1.cri".containerd]
    [plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runc]
      runtime_type = "io.containerd.runc.v2"
      [plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runc.options]
        SystemdCgroup = true  # 使用systemd作为cgroup驱动
  
  [plugins."io.containerd.grpc.v1.cri".registry.mirrors]
    [plugins."io.containerd.grpc.v1.cri".registry.mirrors."docker.io"]
      endpoint = ["https://mirror.ccs.tencentyun.com"]
EOF

systemctl restart containerd
```

#### 安装kubeadm、kubelet、kubectl

```bash
# 添加K8s APT源
curl -fsSL https://pkgs.k8s.io/core:/stable:/v1.28/deb/Release.key | \
  gpg --dearmor -o /etc/apt/keyrings/kubernetes-apt-keyring.gpg

echo 'deb [signed-by=/etc/apt/keyrings/kubernetes-apt-keyring.gpg] \
  https://pkgs.k8s.io/core:/stable:/v1.28/deb/ /' | \
  tee /etc/apt/sources.list.d/kubernetes.list

# 安装指定版本
apt-get update
apt-get install -y kubelet=1.28.6-1.1 kubeadm=1.28.6-1.1 kubectl=1.28.6-1.1
apt-mark hold kubelet kubeadm kubectl  # 锁定版本,防止意外升级
```

#### 关闭Swap

```bash
swapoff -a
sed -i '/swap/d' /etc/fstab
```

**为什么要关闭Swap?**
- K8s的资源限制依赖cgroup,启用Swap会导致资源限制失效
- Swap会严重影响容器性能

#### 加载内核模块

```bash
cat > /etc/modules-load.d/k8s.conf << EOF
overlay        # OverlayFS文件系统
br_netfilter   # 网桥过滤
EOF

modprobe overlay
modprobe br_netfilter
```

### 5.2 初始化第一个Master节点

#### 生成初始化配置

```bash
cat > kubeadm-config.yaml << EOF
apiVersion: kubeadm.k8s.io/v1beta3
kind: ClusterConfiguration
kubernetesVersion: v1.28.6
controlPlaneEndpoint: "10.0.10.10:6443"  # Entry节点的Nginx负载均衡地址
networking:
  podSubnet: "172.16.0.0/16"      # Pod网段(Calico默认)
  serviceSubnet: "10.96.0.0/12"   # Service网段
imageRepository: registry.aliyuncs.com/google_containers  # 国内镜像源
---
apiVersion: kubeproxy.config.k8s.io/v1alpha1
kind: KubeProxyConfiguration
mode: "ipvs"  # 使用IPVS模式,性能优于iptables
EOF
```

#### 初始化集群

执行集群初始化命令:

```bash
kubeadm init --config=kubeadm-config.yaml --upload-certs
```

**常见问题及解决方案**:

1. **Container Runtime错误**
```
[ERROR CRI]: container runtime is not running
```
解决方法: 确保containerd服务已启动
```bash
systemctl start containerd
systemctl enable containerd
```

2. **镜像拉取失败**
```
[ERROR ImagePull]: failed to pull image registry.k8s.io/kube-apiserver:v1.28.6
```
原因分析: kubeadm版本与K8s版本不匹配,导致镜像源配置未生效
解决方法: 重新安装匹配版本的kubeadm

3. **时间同步问题**
证书验证失败通常是由于系统时间不同步导致
解决方法:
```bash
ntpdate cn.pool.ntp.org
# 或使用systemd-timesyncd
timedatectl set-ntp true
```

**成功初始化后的输出**:

```
Your Kubernetes control-plane has initialized successfully!

To start using your cluster, you need to run the following as a regular user:

  mkdir -p $HOME/.kube
  sudo cp -i /etc/kubernetes/admin.conf $HOME/.kube/config
  sudo chown $(id -u):$(id -g) $HOME/.kube/config

Then you can join any number of worker nodes by running the following on each as root:

kubeadm join 10.0.10.10:6443 --token xxx --discovery-token-ca-cert-hash sha256:xxx
```

**重要提示**: 务必保存初始化输出的join命令,其中包含:
- token (有效期24小时)
- certificate-key (有效期2小时,使用--upload-certs参数时生成)
- discovery-token-ca-cert-hash

配置kubectl访问:

```bash
# 配置kubectl
mkdir -p $HOME/.kube
sudo cp /etc/kubernetes/admin.conf $HOME/.kube/config
sudo chown $(id -u):$(id -g) $HOME/.kube/config

# 验证集群状态
kubectl get nodes
# 此时Master节点状态为NotReady,因为尚未安装网络插件,属于正常现象
```

**故障恢复**:
如果初始化失败,需要清理环境后重新初始化:
```bash
kubeadm reset
rm -rf /etc/cni/net.d
rm -rf $HOME/.kube/config
```

### 5.3 配置Nginx负载均衡

在Entry节点配置TCP负载均衡,将6443端口请求分发到3个Master:

```bash
cat > /data/nginx/stream-sites-enabled/k8s-apiserver.conf << EOF
upstream k8s-apiserver {
    server 10.0.30.10:6443 max_fails=3 fail_timeout=30s;
    server 10.0.30.11:6443 max_fails=3 fail_timeout=30s;
    server 10.0.30.12:6443 max_fails=3 fail_timeout=30s;
}

server {
    listen 6443;
    proxy_pass k8s-apiserver;
    proxy_timeout 3s;
    proxy_connect_timeout 1s;
}
EOF

# 修改nginx.conf,在最外层加入stream块
cat >> /data/nginx/nginx.conf << EOF
stream {    
    include /data/nginx/stream-sites-enabled/*;
}
EOF

nginx -s reload
```

**工作原理**:
```
kubectl --> 10.0.10.10:6443(Nginx) --> 负载均衡 --> Master-01/02/03:6443
```

这样即使某个Master宕机,流量会自动切到其他Master,实现高可用。

### 5.4 加入其他Master节点

在Master-02和Master-03上执行:

```bash
# 使用初始化时输出的命令
kubeadm join 10.0.10.10:6443 \
  --token <token> \
  --discovery-token-ca-cert-hash sha256:<hash> \
  --control-plane \
  --certificate-key <certificate-key>

# 如果token过期,在Master-01上重新生成
kubeadm token create --print-join-command
kubeadm init phase upload-certs --upload-certs  # 重新上传证书
```

### 5.5 加入Worker节点

在Node-01和Node-02上执行:

```bash
kubeadm join 10.0.10.10:6443 \
  --token <token> \
  --discovery-token-ca-cert-hash sha256:<hash>
```

### 5.6 安装Calico网络插件

```bash
# 下载Tigera Operator
kubectl create -f https://raw.githubusercontent.com/projectcalico/calico/v3.27.0/manifests/tigera-operator.yaml

# 等待Operator就绪
kubectl wait --namespace tigera-operator \
  --for=condition=ready pod \
  --selector=name=tigera-operator \
  --timeout=90s

# 创建自定义资源配置
cat > custom-resources.yaml << EOF
apiVersion: operator.tigera.io/v1
kind: Installation
metadata:
  name: default
spec:
  calicoNetwork:
    ipPools:
    - blockSize: 26
      cidr: 172.16.0.0/16       # 与kubeadm-config中的podSubnet一致
      encapsulation: VXLANCrossSubnet  # 跨子网使用VXLAN封装
      natOutgoing: Enabled      # Pod访问外网启用NAT
  registry: docker.io
  imagePath: calico
EOF

kubectl create -f custom-resources.yaml

# 监控部署进度
kubectl get pods -n calico-system -w
```

**验证网络**:

```bash
# 检查节点状态,应该都是Ready
kubectl get nodes

# 创建测试Pod
kubectl run test-nginx --image=nginx
kubectl run test-busybox --image=busybox --command -- sleep 3600

# 测试Pod间通信
kubectl exec test-busybox -- wget -O- test-nginx
```

### 5.7 部署Traefik Ingress

```bash
# 创建命名空间
kubectl create namespace traefik

# 部署Traefik(DaemonSet模式,每个Node节点运行一个)
kubectl apply -f - << EOF
apiVersion: v1
kind: ServiceAccount
metadata:
  name: traefik
  namespace: traefik
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: traefik
rules:
  - apiGroups: [""]
    resources: ["services","endpoints","secrets"]
    verbs: ["get","list","watch"]
  - apiGroups: ["extensions","networking.k8s.io"]
    resources: ["ingresses"]
    verbs: ["get","list","watch"]
---
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: traefik
  namespace: traefik
spec:
  selector:
    matchLabels:
      app: traefik
  template:
    metadata:
      labels:
        app: traefik
    spec:
      serviceAccountName: traefik
      hostNetwork: true  # 使用宿主机网络,直接监听80/443端口
      containers:
      - name: traefik
        image: traefik:v2.10
        args:
          - --api.insecure=true
          - --providers.kubernetesingress=true
          - --entrypoints.web.address=:80
          - --entrypoints.websecure.address=:443
        ports:
          - name: web
            containerPort: 80
            hostPort: 80
          - name: websecure
            containerPort: 443
            hostPort: 443
EOF
```

**DaemonSet vs Deployment**:
- DaemonSet: 每个Node一个Pod,配合`hostNetwork=true`实现高性能
- Deployment: 需要NodePort或LoadBalancer,多一层转发

### 5.8 验证集群

```bash
# 检查节点状态
kubectl get nodes
# NAME            STATUS   ROLES           AGE   VERSION
# k8s-master-01   Ready    control-plane   1h    v1.28.6
# k8s-master-02   Ready    control-plane   1h    v1.28.6
# k8s-master-03   Ready    control-plane   1h    v1.28.6
# k8s-node-01     Ready    <none>          1h    v1.28.6
# k8s-node-02     Ready    <none>          1h    v1.28.6

# 检查系统Pod
kubectl get pods -A
# NAMESPACE        NAME                                    READY   STATUS
# calico-system    calico-node-xxx                         1/1     Running
# kube-system      coredns-xxx                             1/1     Running
# kube-system      kube-apiserver-k8s-master-01            1/1     Running
# traefik          traefik-xxx                             1/1     Running
```

---

## 六、CI/CD流程搭建

### 6.1 CI/CD整体架构

```mermaid
graph LR
    A[开发者Push代码] --> B[GitLab触发CI]
    B --> C[构建阶段: Maven编译]
    C --> D[打包阶段: Docker镜像]
    D --> E[推送到Harbor]
    E --> F[部署到QA环境]
    F -->|手动触发| G[部署到生产环境]
    G --> H[K8s滚动更新]
    
    style B fill:#ffcccc
    style E fill:#ccffcc
    style G fill:#ccccff
```

整个CI/CD流程分为以下几个阶段：
1. **build**: 编译Java代码，生成JAR包
2. **package**: 将JAR打包成Docker镜像
3. **deploy_qa**: 自动部署到QA环境
4. **deploy_prod**: 手动部署到生产环境（需审核）

### 6.2 GitLab CI模板化设计

为了管理17个微服务的CI/CD，我设计了模板化的GitLab CI配置，避免重复代码。

#### (1) CI模板项目结构

```
devops/ci-templates/
├── build/
│   ├── java.build.gitlab-ci.yml    # Java构建模板
│   └── node.build.gitlab-ci.yml    # Node构建模板
├── deploy/
│   ├── java.deploy.gitlab-ci.yml   # Java部署模板
│   └── node.deploy.gitlab-ci.yml   # Node部署模板
└── rules/
    └── changes.gitlab-ci.yml        # 变更检测规则
```

#### (2) Java构建模板

```yaml
# devops/ci-templates/build/java.build.gitlab-ci.yml
variables:
  REGISTRY_ADDRESS: harbor.vocoor.com.cn
  REGISTRY_IMAGE_PULL_SECRETS: harbor-secret

stages:
  - build
  - package
  - deploy_qa
  - deploy_prod

.build:
  stage: build
  image: $REGISTRY_ADDRESS/ci/java-build:latest
  script:
    - build.sh  # Maven编译脚本
  artifacts:
    paths:
      - "**/target/*.jar"
    exclude:
      - "**/target/classes/**"     # 排除中间文件
      - "**/target/test-classes/**"
    expire_in: 1 hrs  # 制品保留1小时
  tags:
    - java-build

.package:
  stage: package
  image: $REGISTRY_ADDRESS/ci/java-package:latest
  script:
    - export project_dir=$(pwd)
    - cd $project_dir/$MODULE_FOLDER_NAME
    - package.sh  # Docker打包脚本
  tags:
    - java-package
```

**build.sh脚本**（在CI镜像中）：

```bash
#!/bin/bash
# 使用Maven编译Java项目
mvn clean package -DskipTests \
  -Dmaven.repo.local=/cache/.m2/repository \
  --batch-mode
```

**package.sh脚本**（在CI镜像中）：

```bash
#!/bin/bash
# 构建Docker镜像并推送到Harbor
docker build -t ${REGISTRY_ADDRESS}/${CI_PROJECT_PATH}/${MODULE_NAME}:${CI_COMMIT_SHA:0:8} .
docker push ${REGISTRY_ADDRESS}/${CI_PROJECT_PATH}/${MODULE_NAME}:${CI_COMMIT_SHA:0:8}
```

#### (3) Java部署模板

```yaml
# devops/ci-templates/deploy/java.deploy.gitlab-ci.yml
.deploy_qa:
  stage: deploy_qa
  image: $REGISTRY_ADDRESS/ci/java-deploy-standalone:latest
  variables:
    SPRING_PROFILE_ACTIVE: qa
    JAVA_OPTS: >
      -server
      -XX:+UseContainerSupport
      -XX:MaxRAMPercentage=70.0
      -XX:InitialRAMPercentage=50.0
      -XX:MaxMetaspaceSize=128m
      -XX:+UseG1GC
      -XX:MaxGCPauseMillis=200
      -XX:+HeapDumpOnOutOfMemoryError
      -XX:HeapDumpPath=/dump/heap.hprof
  script:
    - deploy.sh
  environment:
    name: qa

.deploy_prod:
  stage: deploy_prod
  image: $REGISTRY_ADDRESS/ci/java-deploy:latest
  when: manual  # 手动触发
  variables:
    SPRING_PROFILE_ACTIVE: prod
    JAVA_OPTS: >
      -server
      -XX:+UseContainerSupport
      -XX:MaxRAMPercentage=70.0
      -XX:MetaspaceSize=128m
      -XX:MaxMetaspaceSize=256m
      -XX:+UseG1GC
    CPU_REQUEST: "256m"
    CPU_LIMIT: "512m"
    MEMORY_REQUEST: "512Mi"
    MEMORY_LIMIT: "2048Mi"
    REPLICAS: 1
    NAMESPACE: vocoor
  script:
    - deploy.sh deploy
  environment:
    name: prod
```

**deploy.sh脚本**（在CI镜像中）：

```bash
#!/bin/bash
# 生成K8s Deployment YAML并应用
cat <<EOF | kubectl apply -f -
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${MODULE_NAME}
  namespace: ${NAMESPACE}
spec:
  replicas: ${REPLICAS}
  selector:
    matchLabels:
      app: ${MODULE_NAME}
  template:
    metadata:
      labels:
        app: ${MODULE_NAME}
    spec:
      imagePullSecrets:
        - name: ${REGISTRY_IMAGE_PULL_SECRETS}
      containers:
      - name: ${MODULE_NAME}
        image: ${REGISTRY_ADDRESS}/${CI_PROJECT_PATH}/${MODULE_NAME}:${CI_COMMIT_SHA:0:8}
        ports:
          - containerPort: ${MODULE_PORT}
        env:
          - name: SPRING_PROFILES_ACTIVE
            value: "${SPRING_PROFILE_ACTIVE}"
          - name: JAVA_OPTS
            value: "${JAVA_OPTS}"
        resources:
          requests:
            cpu: ${CPU_REQUEST}
            memory: ${MEMORY_REQUEST}
          limits:
            cpu: ${CPU_LIMIT}
            memory: ${MEMORY_LIMIT}
        livenessProbe:
          httpGet:
            path: /actuator/health
            port: ${MODULE_PORT}
          initialDelaySeconds: 60
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /actuator/health
            port: ${MODULE_PORT}
          initialDelaySeconds: 30
          periodSeconds: 5
EOF
```

#### (4) 微服务项目CI配置

每个微服务的`.gitlab-ci.yml`非常简洁，只需引用模板和定义变量：

```yaml
# s2b2b2c-service/.gitlab-ci.yml
include:
  - project: 'devops/ci-templates'
    file: '/rules/changes.gitlab-ci.yml'
  - project: 'devops/ci-templates'
    file: '/build/java.build.gitlab-ci.yml'
  - project: 'devops/ci-templates'
    file: '/deploy/java.deploy.gitlab-ci.yml'

# 编译所有模块
build:
  extends:
    - .build

# gateway服务
package_gateway:
  extends: .package
  variables:
    MODULE_FOLDER_NAME: gateway
    MODULE_NAME: gateway

deploy_gateway_qa:
  extends: .deploy_qa
  variables:
    MODULE_NAME: gateway
  needs:
    - package_gateway

deploy_gateway_prod:
  extends: .deploy_prod
  when: manual
  variables:
    MODULE_NAME: gateway
    MODULE_TYPE: service
    MODULE_PORT: 8888
    INGRESS_HOST: shop-api-prod.vocoor.com.cn
    NAMESPACE: lilishop
  needs:
    - deploy_gateway_qa

# 其他15个服务配置类似...
```

**模板化的好处**：
- 17个微服务共用一套CI模板，减少90%配置代码
- 修改模板后，所有项目自动生效
- 统一JVM参数、资源配置，避免不一致
- 新增服务只需复制几行配置

### 6.3 智能变更检测

为了提升CI效率，我实现了智能变更检测：只有修改了某个服务的代码，才会触发该服务的构建和部署。

#### 变更检测规则

```yaml
# devops/ci-templates/rules/changes.gitlab-ci.yml
.gateway_changes:
  rules:
    - changes:
        - gateway/**/*
        - pom.xml
        - .gitlab-ci.yml

.auth_changes:
  rules:
    - changes:
        - service/auth-service/**/*
        - pom.xml
        - .gitlab-ci.yml

# 其他服务类似...
```

**工作原理**：

```
开发者修改了 gateway/src/main/java/...
    ↓
GitLab检测到 gateway/** 目录变更
    ↓
只触发 gateway 相关的Job:
  - package_gateway
  - deploy_gateway_qa
    ↓
其他15个服务不触发（节省CI时间）
```

**优化效果**：
- 修改前：每次提交触发16个服务编译，耗时15分钟
- 修改后：只触发变更的服务，平均耗时3分钟
- CI效率提升80%

### 6.4 CI镜像设计

为了加速CI构建，我制作了专用的CI镜像，预装所有依赖。

#### Java构建镜像

```dockerfile
# devops/ci-images/java-build/Dockerfile
FROM maven:3.9-eclipse-temurin-17-alpine

# 安装必要工具
RUN apk add --no-cache \
    bash \
    git \
    curl

# 预下载Maven依赖（提升构建速度）
COPY settings.xml /root/.m2/settings.xml
COPY pom.xml /tmp/pom.xml
RUN cd /tmp && mvn dependency:go-offline

# 复制构建脚本
COPY build.sh /usr/local/bin/build.sh
RUN chmod +x /usr/local/bin/build.sh

WORKDIR /builds
```

**settings.xml配置**（使用阿里云Maven镜像）：

```xml
<settings>
  <mirrors>
    <mirror>
      <id>aliyun</id>
      <mirrorOf>central</mirrorOf>
      <url>https://maven.aliyun.com/repository/public</url>
    </mirror>
  </mirrors>
</settings>
```

#### Java打包镜像

```dockerfile
# devops/ci-images/java-package/Dockerfile
FROM docker:20.10-dind

RUN apk add --no-cache \
    bash \
    curl

COPY package.sh /usr/local/bin/package.sh
RUN chmod +x /usr/local/bin/package.sh
```

#### Java部署镜像

```dockerfile
# devops/ci-images/java-deploy/Dockerfile
FROM alpine:latest

# 安装kubectl和helm
RUN apk add --no-cache \
    bash \
    curl \
    && curl -LO https://dl.k8s.io/release/v1.28.6/bin/linux/amd64/kubectl \
    && chmod +x kubectl \
    && mv kubectl /usr/local/bin/

COPY deploy.sh /usr/local/bin/deploy.sh
RUN chmod +x /usr/local/bin/deploy.sh
```

### 6.5 特殊场景处理

#### (1) 支付服务的证书挂载

支付服务需要挂载微信支付证书（apiclient_key.pem、apiclient_cert.pem）：

```yaml
deploy_payment_service_prod:
  variables:
    MODULE_NAME: payment-service
    # 挂载K8s Secret作为文件
    SECRET_NAME: wechat-certificates
    SECRET_MOUNT_PATH: /wechat/certificates
    SECRET_DEFAULT_MODE: "0400"  # 只读权限
    SECRET_ITEMS: "apiclient_key.pem:apiclient_key.pem,apiclient_cert.pem:apiclient_cert.pem"
```

**deploy.sh脚本处理**：

```bash
if [ -n "$SECRET_NAME" ]; then
cat <<EOF
        volumeMounts:
          - name: certificates
            mountPath: ${SECRET_MOUNT_PATH}
            readOnly: true
      volumes:
        - name: certificates
          secret:
            secretName: ${SECRET_NAME}
            defaultMode: ${SECRET_DEFAULT_MODE}
            items:
EOF
  IFS=',' read -ra ITEMS <<< "$SECRET_ITEMS"
  for item in "${ITEMS[@]}"; do
    IFS=':' read -r key path <<< "$item"
    echo "              - key: $key"
    echo "                path: $path"
  done
fi
```

#### (2) SDK模块的Maven Deploy

lilishop-sdk模块需要发布到Maven私服，供其他项目使用：

```yaml
deploy_sdk:
  stage: deploy_qa
  image: ${HARBOR_REGISTRY}/ci/java-build:latest
  variables:
    MODULE_FOLDER_NAME: lilishop-sdk
    MODULE_NAME: lilishop-sdk
  script:
    - cd $project_dir/$MODULE_FOLDER_NAME
    - mvn deploy -DskipTests  # 发布到Maven私服
```

### 6.6 Harbor私有镜像仓库

#### 安装Harbor

```bash
# 下载Harbor离线安装包
wget https://github.com/goharbor/harbor/releases/download/v2.12.0/harbor-offline-installer-v2.12.0.tgz
tar xvf harbor-offline-installer-v2.12.0.tgz
cd harbor

# 修改配置
cp harbor.yml.tmpl harbor.yml
vim harbor.yml
```

```yaml
# harbor.yml关键配置
hostname: harbor.vocoor.com.cn

https:
  port: 443
  certificate: /data/cert/vocoor.com.cn_bundle.crt
  private_key: /data/cert/vocoor.com.cn.key

harbor_admin_password: Harbor12345

database:
  password: root123
  max_idle_conns: 100
  max_open_conns: 900

data_volume: /data/cold/harbor
```

```bash
# 安装
./install.sh

# 配置开机自启
cat > /etc/systemd/system/harbor.service << EOF
[Unit]
Description=Harbor
After=docker.service systemd-networkd.service
Requires=docker.service

[Service]
Type=simple
Restart=on-failure
WorkingDirectory=/root/harbor
ExecStart=/usr/bin/docker compose up
ExecStop=/usr/bin/docker compose down

[Install]
WantedBy=multi-user.target
EOF

systemctl enable harbor
```

#### 配置K8s拉取私有镜像

```bash
# 创建Secret
kubectl create secret docker-registry harbor-secret \
  --docker-server=harbor.vocoor.com.cn \
  --docker-username=admin \
  --docker-password=Harbor12345 \
  --docker-email=admin@vocoor.com.cn

# 在Deployment中引用
spec:
  template:
    spec:
      imagePullSecrets:
        - name: harbor-secret
```

### 6.2 GitLab CI配置

#### .gitlab-ci.yml示例

```yaml
stages:
  - build
  - deploy

variables:
  HARBOR_URL: harbor.vocoor.com.cn
  IMAGE_NAME: $HARBOR_URL/vocoor/$CI_PROJECT_NAME
  IMAGE_TAG: $CI_COMMIT_SHORT_SHA

build:
  stage: build
  image: docker:20.10
  services:
    - docker:20.10-dind
  before_script:
    - docker login -u $HARBOR_USER -p $HARBOR_PASSWORD $HARBOR_URL
  script:
    - docker build -t $IMAGE_NAME:$IMAGE_TAG .
    - docker tag $IMAGE_NAME:$IMAGE_TAG $IMAGE_NAME:latest
    - docker push $IMAGE_NAME:$IMAGE_TAG
    - docker push $IMAGE_NAME:latest
  only:
    - main

deploy:
  stage: deploy
  image: bitnami/kubectl:1.28
  script:
    - kubectl set image deployment/$CI_PROJECT_NAME \
        $CI_PROJECT_NAME=$IMAGE_NAME:$IMAGE_TAG \
        -n production
    - kubectl rollout status deployment/$CI_PROJECT_NAME -n production
  only:
    - main
  when: manual  # 手动触发部署
```

### 6.3 K8s部署示例

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: order-service
  namespace: production
spec:
  replicas: 3
  selector:
    matchLabels:
      app: order-service
  template:
    metadata:
      labels:
        app: order-service
    spec:
      imagePullSecrets:
        - name: harbor-secret
      containers:
      - name: order-service
        image: harbor.vocoor.com.cn/vocoor/order-service:latest
        ports:
          - containerPort: 8080
        env:
          - name: SPRING_PROFILES_ACTIVE
            value: "prod"
          - name: NACOS_SERVER
            value: "10.0.20.10:8848"
        resources:
          requests:
            memory: "512Mi"
            cpu: "500m"
          limits:
            memory: "1Gi"
            cpu: "1000m"
        livenessProbe:
          httpGet:
            path: /actuator/health
            port: 8080
          initialDelaySeconds: 60
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /actuator/health
            port: 8080
          initialDelaySeconds: 30
          periodSeconds: 5
---
apiVersion: v1
kind: Service
metadata:
  name: order-service
  namespace: production
spec:
  selector:
    app: order-service
  ports:
    - protocol: TCP
      port: 8080
      targetPort: 8080
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: order-service
  namespace: production
  annotations:
    kubernetes.io/ingress.class: traefik
spec:
  rules:
    - host: api.vocoor.com.cn
      http:
        paths:
          - path: /order
            pathType: Prefix
            backend:
              service:
                name: order-service
                port:
                  number: 8080
```

---

## 七、运维监控体系

### 7.1 Prometheus + Grafana监控

#### 部署Prometheus

```bash
# 创建ConfigMap
kubectl create configmap prometheus-config \
  --from-file=prometheus.yml \
  -n monitoring

# 部署Prometheus
kubectl apply -f - << EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: prometheus
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: prometheus
  template:
    metadata:
      labels:
        app: prometheus
    spec:
      containers:
      - name: prometheus
        image: prom/prometheus:v2.45.0
        args:
          - '--config.file=/etc/prometheus/prometheus.yml'
          - '--storage.tsdb.path=/prometheus'
          - '--storage.tsdb.retention.time=15d'  # 保留15天数据
        ports:
          - containerPort: 9090
        volumeMounts:
          - name: config
            mountPath: /etc/prometheus
          - name: data
            mountPath: /prometheus
        resources:
          requests:
            memory: "2Gi"
            cpu: "1000m"
      volumes:
        - name: config
          configMap:
            name: prometheus-config
        - name: data
          hostPath:
            path: /data/prometheus
            type: DirectoryOrCreate
EOF
```

#### prometheus.yml配置

```yaml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  # K8s节点监控
  - job_name: 'kubernetes-nodes'
    kubernetes_sd_configs:
      - role: node
    relabel_configs:
      - source_labels: [__address__]
        regex: '(.*):10250'
        replacement: '${1}:9100'
        target_label: __address__
        action: replace

  # K8s Pod监控(需要Pod暴露metrics端口)
  - job_name: 'kubernetes-pods'
    kubernetes_sd_configs:
      - role: pod
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: true
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
        action: replace
        target_label: __metrics_path__
        regex: (.+)

  # Spring Boot应用监控(通过actuator/prometheus暴露指标)
  - job_name: 'spring-boot-apps'
    kubernetes_sd_configs:
      - role: pod
        namespaces:
          names: ['production']
    relabel_configs:
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: true
```

#### Spring Boot应用集成

```xml
<!-- pom.xml -->
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-actuator</artifactId>
</dependency>
<dependency>
    <groupId>io.micrometer</groupId>
    <artifactId>micrometer-registry-prometheus</artifactId>
</dependency>
```

```yaml
# application.yml
management:
  endpoints:
    web:
      exposure:
        include: health,info,prometheus
  metrics:
    tags:
      application: ${spring.application.name}
```

```yaml
# Deployment添加annotations
apiVersion: apps/v1
kind: Deployment
metadata:
  name: order-service
spec:
  template:
    metadata:
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/path: "/actuator/prometheus"
        prometheus.io/port: "8080"
```

#### 部署Grafana

```bash
kubectl apply -f - << EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: grafana
  namespace: monitoring
spec:
  replicas: 1
  selector:
    matchLabels:
      app: grafana
  template:
    metadata:
      labels:
        app: grafana
    spec:
      containers:
      - name: grafana
        image: grafana/grafana:10.0.0
        ports:
          - containerPort: 3000
        env:
          - name: GF_SECURITY_ADMIN_PASSWORD
            value: "admin123"
        volumeMounts:
          - name: data
            mountPath: /var/lib/grafana
      volumes:
        - name: data
          hostPath:
            path: /data/grafana
EOF
```

#### 推荐的Grafana Dashboard

1. **Node Exporter Full** (ID: 1860)
   - 监控服务器CPU、内存、磁盘、网络

2. **Spring Boot 2.1 Statistics** (ID: 6756)
   - 监控JVM、HTTP请求、数据库连接池

3. **Kubernetes Cluster Monitoring** (ID: 7249)
   - 监控K8s集群整体状态

导入方式: Grafana界面 -> Dashboards -> Import -> 输入ID

### 7.2 ELK日志收集

#### 日志架构

```
应用日志 --> Logstash --> Elasticsearch --> Kibana
```

#### Logstash配置

```conf
# logstash-springboot.conf
input {
  tcp {
    mode => "server"
    host => "0.0.0.0"
    port => 4560
    codec => json_lines
  }
}

filter {
  # 解析日志级别
  if [level] {
    mutate {
      add_field => { "log_level" => "%{level}" }
    }
  }
  
  # 提取微服务名称
  if [spring.application.name] {
    mutate {
      add_field => { "service_name" => "%{[spring.application.name]}" }
    }
  }
  
  # 时间戳处理
  date {
    match => ["timestamp", "yyyy-MM-dd HH:mm:ss.SSS"]
    target => "@timestamp"
  }
}

output {
  elasticsearch {
    hosts => ["http://10.0.20.10:9200"]
    index => "vocoor-logs-%{+YYYY.MM.dd}"
  }
}
```

#### Spring Boot集成Logstash

```xml
<dependency>
    <groupId>net.logstash.logback</groupId>
    <artifactId>logstash-logback-encoder</artifactId>
    <version>7.3</version>
</dependency>
```

```xml
<!-- logback-spring.xml -->
<configuration>
    <appender name="LOGSTASH" class="net.logstash.logback.appender.LogstashTcpSocketAppender">
        <destination>10.0.20.10:4560</destination>
        <encoder class="net.logstash.logback.encoder.LoggingEventCompositeJsonEncoder">
            <providers>
                <timestamp/>
                <message/>
                <loggerName/>
                <threadName/>
                <logLevel/>
                <stackTrace/>
                <context/>
            </providers>
        </encoder>
    </appender>

    <root level="INFO">
        <appender-ref ref="LOGSTASH"/>
    </root>
</configuration>
```

#### Kibana日志查询技巧

```
# 查询ERROR级别日志
log_level: "ERROR"

# 查询某个服务的日志
service_name: "order-service"

# 时间范围查询
@timestamp: [2024-01-01 TO 2024-01-31]

# 组合查询
service_name: "order-service" AND log_level: "ERROR" AND message: *timeout*
```

### 7.3 告警配置

#### Alertmanager部署

```bash
kubectl apply -f - << EOF
apiVersion: v1
kind: ConfigMap
metadata:
  name: alertmanager-config
  namespace: monitoring
data:
  alertmanager.yml: |
    global:
      resolve_timeout: 5m
    
    route:
      group_by: ['alertname', 'cluster']
      group_wait: 10s
      group_interval: 10s
      repeat_interval: 1h
      receiver: 'wechat'
    
    receivers:
      - name: 'wechat'
        wechat_configs:
          - corp_id: 'your_corp_id'
            to_party: '1'
            agent_id: 'your_agent_id'
            api_secret: 'your_secret'
            send_resolved: true
EOF
```

#### 告警规则示例

```yaml
groups:
  - name: node_alerts
    interval: 30s
    rules:
      # CPU使用率告警
      - alert: HighCPUUsage
        expr: 100 - (avg by(instance) (irate(node_cpu_seconds_total{mode="idle"}[5m])) * 100) > 80
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "服务器CPU使用率过高"
          description: "{{ $labels.instance }} CPU使用率已达 {{ $value }}%"

      # 内存使用率告警
      - alert: HighMemoryUsage
        expr: (1 - (node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)) * 100 > 85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "服务器内存使用率过高"
          description: "{{ $labels.instance }} 内存使用率已达 {{ $value }}%"

      # 磁盘使用率告警
      - alert: HighDiskUsage
        expr: (1 - (node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"})) * 100 > 80
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "磁盘使用率过高"
          description: "{{ $labels.instance }} 根分区使用率已达 {{ $value }}%"

  - name: application_alerts
    interval: 30s
    rules:
      # 应用健康检查失败
      - alert: ApplicationDown
        expr: up{job="spring-boot-apps"} == 0
        for: 1m
        labels:
          severity: critical
        annotations:
          summary: "应用服务不可用"
          description: "{{ $labels.kubernetes_pod_name }} 健康检查失败"

      # API响应时间过长
      - alert: SlowAPIResponse
        expr: histogram_quantile(0.95, rate(http_server_requests_seconds_bucket[5m])) > 2
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "API响应时间过长"
          description: "{{ $labels.uri }} P95响应时间为 {{ $value }}秒"

      # JVM内存使用率过高
      - alert: HighJVMMemory
        expr: (jvm_memory_used_bytes{area="heap"} / jvm_memory_max_bytes{area="heap"}) * 100 > 85
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "JVM堆内存使用率过高"
          description: "{{ $labels.kubernetes_pod_name }} JVM堆内存使用率为 {{ $value }}%"
```

---

## 八、踩坑记录与运维经验

### 8.1 网络相关问题

#### 问题1: Pod无法访问外网

**现象**: Pod内`curl baidu.com`超时

**原因**: `no_proxy`配置不当,K8s API Server的流量被代理

**解决**:
```bash
# 确保no_proxy包含K8s相关网段
export no_proxy=localhost,127.0.0.1,10.0.0.0/8,172.16.0.0/16,10.96.0.0/12,.svc,.cluster.local
```

#### 问题2: Service无法访问

**现象**: `curl <service-ip>` 超时

**排查步骤**:
```bash
# 1. 检查Service是否正确创建
kubectl get svc -n <namespace>

# 2. 检查Endpoints
kubectl get endpoints <service-name> -n <namespace>
# 如果ENDPOINTS为空,说明没有Pod匹配Service的selector

# 3. 检查Pod的labels
kubectl get pods --show-labels -n <namespace>

# 4. 测试Pod直连
kubectl run test --rm -it --image=busybox -- sh
wget -O- <pod-ip>:8080
```

#### 问题3: Calico网络异常

**现象**: 节点NotReady,Calico Pod CrashLoopBackOff

**排查**:
```bash
# 查看Calico日志
kubectl logs -n calico-system <calico-pod> -c calico-node

# 常见错误1: BGP端口被占用
# 解决: 检查179端口是否被占用
netstat -tunlp | grep 179

# 常见错误2: IP池冲突
# 解决: 删除现有IP池重建
kubectl delete ippools.crd.projectcalico.org default-ipv4-ippool
kubectl apply -f custom-resources.yaml
```

### 8.2 存储相关问题

#### 问题1: PVC一直Pending

**现象**: PVC状态为Pending,Pod无法启动

**原因**: 没有配置StorageClass

**解决**: 使用HostPath或NFS作为存储后端

```yaml
# 简单方案: local-path-provisioner
kubectl apply -f https://raw.githubusercontent.com/rancher/local-path-provisioner/v0.0.24/deploy/local-path-storage.yaml

# 设置为默认StorageClass
kubectl patch storageclass local-path \
  -p '{"metadata": {"annotations":{"storageclass.kubernetes.io/is-default-class":"true"}}}'
```

#### 问题2: MySQL数据丢失

**现象**: MySQL容器重启后数据丢失

**原因**: 没有正确挂载数据目录

**解决**:
```yaml
# 确保volumes正确挂载
volumes:
  - /data/hot/mysql:/var/lib/mysql  # 数据目录
  - /data/hot/mysql/log:/var/log/mysql  # 日志目录
```

**备份策略**:
```bash
# 每天凌晨2点自动备份
crontab -e
0 2 * * * docker exec mysql mysqldump -uroot -p'password' --all-databases | gzip > /data/backup/mysql_$(date +\%Y\%m\%d).sql.gz

# 保留7天备份
find /data/backup -name "mysql_*.sql.gz" -mtime +7 -delete
```

### 8.3 性能优化经验

#### 优化1: JVM参数调优

```bash
# Dockerfile中设置JVM参数
ENV JAVA_OPTS="-Xms512m -Xmx1024m \
  -XX:+UseG1GC \
  -XX:MaxGCPauseMillis=200 \
  -XX:+HeapDumpOnOutOfMemoryError \
  -XX:HeapDumpPath=/tmp/heapdump.hprof \
  -Duser.timezone=Asia/Shanghai"
```

**参数说明**:
- `-Xms/-Xmx`: 初始堆/最大堆,建议设置相同避免动态扩容
- `-XX:+UseG1GC`: 使用G1垃圾回收器,适合大堆内存
- `-XX:MaxGCPauseMillis`: 目标GC停顿时间
- `-XX:+HeapDumpOnOutOfMemoryError`: OOM时自动Dump堆内存,方便排查

#### 优化2: Nginx缓存静态资源

```nginx
location ~* \.(jpg|jpeg|png|gif|css|js|woff|woff2)$ {
    expires 7d;                # 客户端缓存7天
    add_header Cache-Control "public, immutable";
    
    proxy_cache my_cache;      # 服务端缓存
    proxy_cache_valid 200 7d;
    proxy_cache_key $uri;
}
```

#### 优化3: MySQL慢查询优化

```sql
-- 开启慢查询日志
SET GLOBAL slow_query_log = 'ON';
SET GLOBAL long_query_time = 1;  -- 查询超过1秒记录

-- 查看慢查询
SELECT * FROM mysql.slow_log ORDER BY query_time DESC LIMIT 10;

-- 分析表
EXPLAIN SELECT * FROM orders WHERE user_id = 123;

-- 添加索引
CREATE INDEX idx_user_id ON orders(user_id);
```

### 8.4 故障排查技巧

#### 技巧1: 快速定位异常Pod

```bash
# 查看所有非Running状态的Pod
kubectl get pods -A --field-selector=status.phase!=Running

# 查看最近重启的Pod
kubectl get pods -A --sort-by='.status.containerStatuses[0].restartCount' | tail -10

# 查看Pod事件
kubectl describe pod <pod-name> -n <namespace>
```

#### 技巧2: 进入容器调试

```bash
# 进入运行中的容器
kubectl exec -it <pod-name> -n <namespace> -- sh

# 容器无shell时,使用临时容器(K8s 1.23+)
kubectl debug <pod-name> -n <namespace> -it --image=busybox

# 查看容器文件系统
kubectl cp <pod-name>:/app/logs/error.log ./error.log -n <namespace>
```

#### 技巧3: 实时查看日志

```bash
# 查看最近100行日志
kubectl logs <pod-name> -n <namespace> --tail=100

# 实时追踪日志
kubectl logs -f <pod-name> -n <namespace>

# 查看前一个容器的日志(Pod重启后)
kubectl logs <pod-name> -n <namespace> --previous

# 多个Pod同时查看日志(需要stern工具)
stern <service-name> -n <namespace>
```

### 8.5 安全加固建议

#### 1. 网络策略

```yaml
# 禁止默认Pod间通信
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: deny-all
  namespace: production
spec:
  podSelector: {}
  policyTypes:
    - Ingress
    - Egress

---
# 只允许从API网关访问
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-from-gateway
  namespace: production
spec:
  podSelector:
    matchLabels:
      app: order-service
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: gateway
      ports:
        - protocol: TCP
          port: 8080
```

#### 2. RBAC权限控制

```yaml
# 创建只读用户
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: pod-reader
  namespace: production
rules:
  - apiGroups: [""]
    resources: ["pods", "pods/log"]
    verbs: ["get", "list"]

---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-pods
  namespace: production
subjects:
  - kind: User
    name: developer
    apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: Role
  name: pod-reader
  apiGroup: rbac.authorization.k8s.io
```

#### 3. 敏感信息管理

```bash
# 使用Secret存储密码
kubectl create secret generic mysql-password \
  --from-literal=password='WgaB30kL9_mN2a' \
  -n production

# 在Pod中引用
env:
  - name: MYSQL_PASSWORD
    valueFrom:
      secretKeyRef:
        name: mysql-password
        key: password
```

---

## 九、成本与性能数据

### 9.1 资源使用情况

| 项目 | 配置 | 实际使用率 | 说明 |
|------|------|-----------|------|
| K8s Master | 3台 4C/8G | CPU 20%, 内存 50% | Master负载较低 |
| K8s Node | 2台 8C/32G | CPU 60%, 内存 70% | 可按需扩容 |
| Middleware | 1台 8C/32G | CPU 40%, 内存 80% | MySQL/ES占大头 |

### 9.2 性能指标

- **服务启动时间**: 30-45秒(Spring Boot应用)
- **API平均响应时间**: 50-200ms(P95: 500ms)
- **数据库连接池**: 平均使用20/100,高峰期50/100
- **日志写入速度**: 5000条/秒(Logstash)

### 9.3 成本分析

| 类型 | 月成本 | 年成本 | 备注 |
|------|--------|--------|------|
| 云主机(8台) | ¥4500 | ¥54000 | 包年优惠8折 |
| 云硬盘(2TB) | ¥300 | ¥3600 | SSD+HDD混合 |
| 公网带宽(20M) | ¥200 | ¥2400 | 按固定带宽 |
| **总计** | **¥5000** | **¥60000** | - |

**节约成本技巧**:
1. 使用腾讯云/阿里云的"年付8折"优惠
2. 开发环境用"竞价实例"(最低1折,但会被回收)
3. 使用对象存储(COS/OSS)替代云硬盘存储图片/视频

---

## 十、总结与展望

### 10.1 项目成果

经过约10天的搭建,我们完成了:

1. **高可用K8s集群**: 3Master+2Node,单点故障自动切换
2. **完整CI/CD流程**: GitLab -> Harbor -> K8s,发布只需5分钟
3. **全链路监控**: Prometheus+Grafana实时监控,告警及时通知
4. **集中式日志**: ELK收集所有服务日志,快速定位问题

### 10.2 踩过的坑

1. **网络代理配置**: `no_proxy`配置不当导致Pod无法访问K8s API
2. **Calico版本兼容**: operator版本与calico版本不匹配导致网络异常
3. **存储权限**: MySQL容器因目录权限问题无法启动
4. **时间同步**: Master节点时间不同步导致证书验证失败

### 10.3 未来优化方向

1. **自动扩缩容**: 接入HPA(Horizontal Pod Autoscaler),根据CPU/内存自动扩容
2. **服务网格**: 引入Istio,实现更细粒度的流量控制和灰度发布
3. **多集群管理**: 使用Rancher或KubeSphere统一管理多个K8s集群
4. **成本优化**: 使用Spot实例+自动扩缩容,降低50%成本

---

## 附录: 常用命令速查

### K8s常用命令

```bash
# 查看资源
kubectl get nodes/pods/svc/deploy -A
kubectl describe pod <name> -n <ns>
kubectl logs -f <pod> -n <ns>

# 执行命令
kubectl exec -it <pod> -n <ns> -- sh
kubectl port-forward <pod> 8080:8080 -n <ns>

# 应用部署
kubectl apply -f deploy.yaml
kubectl rollout restart deployment <name> -n <ns>
kubectl rollout status deployment <name> -n <ns>
kubectl rollout undo deployment <name> -n <ns>  # 回滚

# 扩缩容
kubectl scale deployment <name> --replicas=5 -n <ns>

# 删除资源
kubectl delete pod <name> -n <ns>
kubectl delete pod --force --grace-period=0 <name> -n <ns>  # 强制删除
```

### Docker Compose常用命令

```bash
# 启动服务
docker compose up -d

# 查看日志
docker compose logs -f <service>

# 重启单个服务
docker compose restart <service>

# 重新构建并启动
docker compose down <service>
docker compose up -d --no-deps --build <service>

# 停止所有服务
docker compose down
```

### 监控告警

```bash
# Prometheus查询
up{job="kubernetes-pods"}  # 查看Pod存活状态
rate(http_requests_total[5m])  # 5分钟内的请求速率
histogram_quantile(0.95, rate(http_request_duration_seconds_bucket[5m]))  # P95延迟

# 告警测试
curl -X POST http://prometheus:9090/-/reload  # 重新加载配置
amtool alert query  # 查看当前告警
```

---

**作者**: Andy  
**创建时间**: 2025年1月  
**最后更新**: 2025年1月  
**关键词**: Kubernetes, 腾讯云, 高可用, CI/CD, 微服务, DevOps

**相关文章**:
- [DeepSeek大模型在业务系统中的应用实践](#)
- [微服务架构下的分布式事务解决方案](#)

如有问题或建议,欢迎通过GitHub交流: https://github.com/gOODiDEA2002
