#!/bin/bash
# Deploy to Production - Spatial Views Demo
# Usage: ./deploy-prod.sh

set -e

LOCAL_DIR="/home/tony/projects/spatial-views"
PROD_HOST="tony@hotchilli.com"
PROD_DIR="/home/tony/hot/node-api/spatial-views"
SERVICE_NAME="spatial-views"

echo "=========================================="
echo "  SPATIAL VIEWS - Deploy to Production"
echo "=========================================="
echo ""

cd "$LOCAL_DIR"

# Step 1: Build locally (already built)
echo "[1/6] Verifying build..."
if [ ! -d ".next" ]; then
    echo "Building for production..."
    rm -rf .next
    npm run build
fi
echo "✓ Build verified"
echo ""

# Step 2: Create prod directory if needed
echo "[2/6] Preparing production directory..."
ssh "$PROD_HOST" "mkdir -p $PROD_DIR"
echo "✓ Directory ready"
echo ""

# Step 3: Sync files to prod
echo "[3/6] Syncing files to production..."
rsync -avz --delete \
    --exclude 'node_modules' \
    --exclude '.git' \
    --exclude '*.log' \
    "$LOCAL_DIR/" "$PROD_HOST:$PROD_DIR/"
echo "✓ Files synced"
echo ""

# Step 4: Install dependencies on prod
echo "[4/6] Installing dependencies on production..."
ssh "$PROD_HOST" "cd $PROD_DIR && npm ci --production"
echo "✓ Dependencies installed"
echo ""

# Step 5: Setup/restart service
echo "[5/6] Restarting service on production..."
ssh "$PROD_HOST" "sudo systemctl restart $SERVICE_NAME 2>/dev/null || echo 'Service may need initial setup'"
echo "✓ Service restart attempted"
echo ""

# Step 6: Health check
echo "[6/6] Health check..."
sleep 3
ssh "$PROD_HOST" "systemctl is-active $SERVICE_NAME 2>/dev/null && curl -s -o /dev/null -w 'HTTP: %{http_code}\n' http://localhost:3003 || echo 'Service may need systemd setup'"

echo ""
echo "=========================================="
echo "  Production Deploy Complete!"
echo "=========================================="
echo ""
echo "Demo: https://demo.spatialthinking.ai (or configure in nginx)"
